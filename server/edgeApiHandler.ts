import { BLOG_POSTS } from "../services/blogData";
import { checkVidboltAvailability, handleVidboltProxy } from "./vidboltProxy";
import {
  handleCustomPlayerStreamResolve,
  handleCustomPlayerProxy,
  handleCustomPlayerSubtitles,
} from "./customPlayerStream";
import { handleIptvChannelsRequest, markIptvStreamDead } from "./iptvDirectory";
import { handleSportsHlsRequest } from "./sportsHlsResolver";

const BASE_URL = "https://mooflix.online";
const FALLBACK_TMDB_KEY = "f4c3361d4917e9f25f79f339356eb8d9";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export interface EdgeEnv {
  TMDB_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ASSETS?: { fetch: (req: Request | URL | string) => Promise<Response> };
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const edgeInFlight = new Map<string, Promise<Response>>();

function getDefaultEdgeCache(): Cache | null {
  try {
    const c = (globalThis as any).caches;
    return c && c.default ? (c.default as Cache) : null;
  } catch {
    return null;
  }
}

async function withEdgeCache(
  req: Request,
  producer: () => Promise<Response>,
  options: {
    bypass?: boolean;
    coalesce?: boolean;
    waitUntil?: (p: Promise<unknown>) => void;
    forceCacheControl?: string;
  } = {}
): Promise<Response> {
  if (req.method !== "GET" || options.bypass || req.headers.get("range")) {
    return producer();
  }
  const cache = getDefaultEdgeCache();
  const cacheKey = new Request(req.url, { method: "GET" });

  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch {}
  }

  const runAndStore = async (): Promise<Response> => {
    const rawRes = await producer();
    let res = rawRes;
    if (options.forceCacheControl && rawRes.status === 200) {
      const hdrs = new Headers(rawRes.headers);
      const existingCc = (hdrs.get("cache-control") || "").toLowerCase();
      if (!existingCc.includes("s-maxage")) {
        hdrs.set("Cache-Control", options.forceCacheControl);
        res = new Response(rawRes.body, {
          status: rawRes.status,
          statusText: rawRes.statusText,
          headers: hdrs,
        });
      }
    }

    if (cache && res.status === 200) {
      const cc = (res.headers.get("cache-control") || "").toLowerCase();
      if (!cc.includes("no-store") && !cc.includes("no-cache") && !cc.includes("private") && (cc.includes("s-maxage") || cc.includes("max-age"))) {
        try {
          const putPromise = cache.put(cacheKey, res.clone()).catch(() => {});
          if (options.waitUntil) {
            options.waitUntil(putPromise);
          } else {
            void putPromise;
          }
        } catch {}
      }
    }
    return res;
  };

  const isCloudflareWorkers =
    typeof (globalThis as any).WebSocketPair !== "undefined" ||
    typeof (globalThis as any).caches?.default !== "undefined";

  if (!options.coalesce || isCloudflareWorkers) {
    return runAndStore();
  }

  const existing = edgeInFlight.get(req.url);
  if (existing) {
    try {
      const shared = await existing;
      return shared.clone();
    } catch {}
  }

  const flight = runAndStore().finally(() => {
    edgeInFlight.delete(req.url);
  });
  edgeInFlight.set(req.url, flight);
  const first = await flight;
  return first.clone();
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function htmlResponse(html: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Referrer-Policy": "no-referrer-when-downgrade",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&apos;")
    .replace(/"/g, "&quot;")
    .replace(/>/g, "&gt;")
    .replace(/</g, "&lt;");
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function fetchStaticJson(origin: string, assetPath: string, env?: EdgeEnv): Promise<any | null> {
  try {
    const assetUrl = new URL(assetPath, origin);
    const res = env?.ASSETS
      ? await env.ASSETS.fetch(new Request(assetUrl.toString()))
      : await fetchWithTimeout(assetUrl.toString(), {}, 2500);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function handlePlayerResolve(url: URL, env: EdgeEnv): Promise<Response> {
  const tmdbKey = env.TMDB_API_KEY || FALLBACK_TMDB_KEY;
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  let tmdbId = (url.searchParams.get("tmdbId") || "").trim();
  let imdbId = (url.searchParams.get("imdbId") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  if (tmdbId.startsWith("tt") && !imdbId) {
    imdbId = tmdbId;
    tmdbId = "";
  }

  try {
    if (!tmdbId && imdbId.startsWith("tt")) {
      const findRes = await fetchWithTimeout(
        `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?api_key=${tmdbKey}&external_source=imdb_id`,
        {},
        3000
      );
      if (findRes.ok) {
        const findData: any = await findRes.json();
        const match = isTv
          ? findData.tv_results?.[0] || findData.movie_results?.[0]
          : findData.movie_results?.[0] || findData.tv_results?.[0];
        if (match?.id) tmdbId = String(match.id);
      }
    }

    if (tmdbId && (!imdbId || !imdbId.startsWith("tt"))) {
      const extRes = await fetchWithTimeout(
        `https://api.themoviedb.org/3/${isTv ? "tv" : "movie"}/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbKey}`,
        {},
        3000
      );
      if (extRes.ok) {
        const extData: any = await extRes.json();
        if (extData?.imdb_id && String(extData.imdb_id).startsWith("tt")) {
          imdbId = String(extData.imdb_id);
        }
      }
    }
  } catch {
    // Non-blocking ID cross-resolution fallback
  }

  const browserHeaders = {
    "User-Agent": DEFAULT_UA,
    Accept: "text/html,application/json,*/*;q=0.8",
  };

  const checkServer1 = async (): Promise<boolean | "unknown"> => (tmdbId ? true : "unknown");

  const checkServer2 = async (): Promise<boolean | "unknown"> => {
    if (!imdbId || !imdbId.startsWith("tt")) return false;
    const sPad = String(season).padStart(2, "0");
    const ePad = String(episode).padStart(2, "0");
    const play4uUrl = isTv
      ? `https://play4u.org/series/${encodeURIComponent(imdbId)}/s-${sPad}/ep-${ePad}`
      : `https://play4u.org/${encodeURIComponent(imdbId)}`;
    try {
      const r = await fetchWithTimeout(
        play4uUrl,
        { headers: { ...browserHeaders, Referer: "https://mooflix.online/" } },
        2800
      );
      if (r.status === 404 || r.status >= 500) return false;
      if (!r.ok) return "unknown";
      const html = await r.text();
      if (/<title>\s*Not found\s*<\/title>/i.test(html) || /Video not found\./i.test(html)) {
        return false;
      }
      return true;
    } catch {
      return "unknown";
    }
  };

  const checkServer4 = async (): Promise<boolean | "unknown"> => {
    if (!tmdbId) return false;
    const nxshaUrl = isTv
      ? `https://nxsha.space/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}?disable_ad=true&disable_ads=true&ads=0&no_ads=1`
      : `https://nxsha.space/embed/movie/${encodeURIComponent(tmdbId)}?disable_ad=true&disable_ads=true&ads=0&no_ads=1`;
    try {
      const r = await fetchWithTimeout(nxshaUrl, { headers: browserHeaders }, 2800);
      if (r.status === 404 || !r.ok) return false;
      const html = await r.text();
      if (html.includes("__next_error__") || /not\s*found/i.test(html.slice(0, 1200))) {
        return false;
      }
      return true;
    } catch {
      return "unknown";
    }
  };

  const [s1, s3, s4] = await Promise.all([checkServer1(), checkServer2(), checkServer4()]);

  let recommendedServer: "1" | "3" | "4" = "1";
  if (s1 === true) {
    recommendedServer = "1";
  } else if (s1 === false) {
    if (s3 === true || s3 === "unknown") recommendedServer = "3";
    else recommendedServer = "4";
  }

  return jsonResponse(
    {
      resolvedTmdbId: tmdbId || "",
      resolvedImdbId: imdbId || "",
      availability: {
        "1": s1,
        "3": s3,
        "4": s4,
      },
      recommendedServer,
    },
    200,
    {
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
    }
  );
}

async function handlePlayerProxy(req: Request, url: URL): Promise<Response> {
  const type = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = type === "tv" || type === "series";
  const tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("id") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  if (!tmdbId) {
    return htmlResponse(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;opacity:.85;font-size:14px;">Stream unavailable on Server 1.</div></body></html>`);
  }

  const targetPath = isTv
    ? `/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
    : `/embed/movie/${encodeURIComponent(tmdbId)}`;
  return handleVidboltProxy(req, targetPath);
}

async function handlePlay4u(url: URL): Promise<Response> {
  const imdbId = url.searchParams.get("imdbId") || "";
  const tmdbId = url.searchParams.get("tmdbId") || "";
  const rawType = url.searchParams.get("type") || "";
  const type = rawType === "series" || rawType === "tv" ? "tv" : "movie";
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  const fallbackUrl =
    type === "movie"
      ? `https://rozgarlelo.modiplay.xyz/embed/tmdb/movie?id=${tmdbId || imdbId}`
      : `https://rozgarlelo.modiplay.xyz/embed/tmdb/tv?id=${tmdbId || imdbId}&s=${season}&e=${episode}`;

  if (!imdbId || !imdbId.startsWith("tt")) {
    return Response.redirect(fallbackUrl, 302);
  }

  const sPad = String(season).padStart(2, "0");
  const ePad = String(episode).padStart(2, "0");
  const play4uTarget =
    type === "movie"
      ? `https://play4u.org/${imdbId}`
      : `https://play4u.org/series/${imdbId}/s-${sPad}/ep-${ePad}`;

  try {
    const checkRes = await fetchWithTimeout(
      play4uTarget,
      { headers: { "User-Agent": DEFAULT_UA, Referer: "https://mooflix.online/" } },
      2500
    );
    const body = checkRes.ok ? await checkRes.text() : "";
    const isValid =
      checkRes.status === 200 &&
      !/<title>\s*Not found\s*<\/title>/i.test(body) &&
      !/Video not found\./i.test(body);
    return Response.redirect(isValid ? play4uTarget : fallbackUrl, 302);
  } catch {
    return Response.redirect(fallbackUrl, 302);
  }
}

async function buildStaticSportsFallback(origin: string, env: EdgeEnv) {
  const staticData = await fetchStaticJson(origin, "/data/sports_streams.json", env);
  if (!staticData) return null;

  const categoriesMap = new Map<string, any[]>();
  const allEvents = [...(staticData["Live Events"] || []), ...(staticData["Upcoming Events"] || [])];

  allEvents.forEach((ev: any, idx: number) => {
    const cat = ev.category || "Sports";
    if (!categoriesMap.has(cat)) categoriesMap.set(cat, []);
    categoriesMap.get(cat)!.push({
      id: ev.id || `ev-${idx}`,
      name: ev.name,
      poster: ev.poster || "https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?w=800",
      starts_at: ev.status === "live" ? Math.floor(Date.now() / 1000) - 1800 : Math.floor(Date.now() / 1000) + 7200,
      ends_at: Math.floor(Date.now() / 1000) + 14400,
      category_name: cat,
      status: ev.status === "live" ? "live" : "upcoming",
      league: cat,
      viewers: 15000 + ((idx * 211) % 25000),
      always_live: ev.status === "live" ? 1 : 0,
      sources: (ev.streams || []).map((s: any, sIdx: number) => ({
        source: s.name || `Server ${sIdx + 1}`,
        id: `${ev.id || idx}-s${sIdx + 1}`,
        name: s.name || `Server ${sIdx + 1}`,
        embed: s.url || "",
        hd: 1,
      })),
      iframe: ev.streams?.[0]?.url || "",
    });
  });

  const streams = Array.from(categoriesMap.entries()).map(([category, sList], i) => ({
    id: i + 1,
    category,
    streams: sList,
  }));

  return { success: true, isFallback: true, timestamp: Math.floor(Date.now() / 1000), streams };
}

function normalizeSportsKey(name: string): string {
  return (name || "")
    .toLowerCase()
    .replace(/\b(live|hd|sd|stream|match|channel|24\/7)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function mergePpvIntoOndemand(ondemandData: any, ppvData: any): any {
  if (!ppvData || !Array.isArray(ppvData.streams)) return ondemandData;
  const ppvIndex = new Map<string, any[]>();

  for (const cat of ppvData.streams) {
    for (const s of cat?.streams || []) {
      const key = normalizeSportsKey(s?.name || "");
      if (!key) continue;
      const list = ppvIndex.get(key) || [];
      const embedUrl = s?.iframe || s?.embed || "";
      if (embedUrl) {
        list.push({
          source: "ppv",
          id: `ppv-${s.id || list.length + 1}`,
          name: "PPV Backup HD",
          hd: 1,
          embed: embedUrl,
        });
      }
      for (const src of s?.sources || []) {
        if (src?.embed) {
          list.push({
            source: "ppv",
            id: `ppv-src-${src.id || list.length + 1}`,
            name: src.name || "PPV Backup HD",
            hd: src.hd ?? 1,
            embed: src.embed,
          });
        }
      }
      if (list.length > 0) ppvIndex.set(key, list);
    }
  }

  const enrichedCategories = (ondemandData.streams || []).map((cat: any) => ({
    ...cat,
    streams: (cat?.streams || []).map((s: any) => {
      const key = normalizeSportsKey(s?.name || "");
      const extras = ppvIndex.get(key);
      if (!extras || extras.length === 0) return s;
      const existing = Array.isArray(s.sources) ? [...s.sources] : [];
      const seen = new Set(existing.map((x: any) => x?.embed).filter(Boolean));
      for (const ex of extras) {
        if (ex.embed && !seen.has(ex.embed)) {
          seen.add(ex.embed);
          existing.push(ex);
        }
      }
      return { ...s, sources: existing };
    }),
  }));

  return { ...ondemandData, streams: enrichedCategories };
}

async function handleOndemandStreams(url: URL, env: EdgeEnv): Promise<Response> {
  const [ondemandResult, ppvResult] = await Promise.allSettled([
    fetchWithTimeout(
      "https://ondemand.st/papi/api/streams",
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "application/json, text/plain, */*",
          Referer: "https://ondemand.st/",
        },
        redirect: "follow",
      },
      5500
    ).then(async (res) => {
      if (!res.ok) return null;
      const rawText = await res.text();
      if (!rawText.trim().startsWith("{")) return null;
      const data: any = JSON.parse(rawText);
      return data && Array.isArray(data.streams) && data.streams.length > 0 ? data : null;
    }),
    fetchWithTimeout(
      "https://api.ppv.st/api/streams",
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "application/json, text/plain, */*",
          Referer: "https://ppv.st/",
        },
        redirect: "follow",
      },
      5000
    ).then(async (res) => {
      if (!res.ok) return null;
      const rawText = await res.text();
      if (!rawText.trim().startsWith("{")) return null;
      const data: any = JSON.parse(rawText);
      return data && Array.isArray(data.streams) && data.streams.length > 0 ? data : null;
    }),
  ]);

  const ondemandData = ondemandResult.status === "fulfilled" ? ondemandResult.value : null;
  const ppvData = ppvResult.status === "fulfilled" ? ppvResult.value : null;

  if (ondemandData) {
    const merged = mergePpvIntoOndemand(ondemandData, ppvData);
    return jsonResponse(
      { ...merged, isFallback: false, source: "ondemand-live" },
      200,
      {
        "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=180",
      }
    );
  }

  if (ppvData) {
    return jsonResponse(
      { ...ppvData, isFallback: false, source: "ppv-live" },
      200,
      {
        "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=180",
      }
    );
  }

  // 3. Static fallback tagged with isFallback: true & no-cache so client retries live CORS directly
  const fallback = await buildStaticSportsFallback(url.origin, env);
  if (fallback) {
    return jsonResponse(fallback, 200, {
      "Cache-Control": "no-cache, no-store, must-revalidate",
    });
  }

  return jsonResponse({ success: true, isFallback: true, streams: [] }, 200, {
    "Cache-Control": "no-cache, no-store, must-revalidate",
  });
}

function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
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

function getEffectiveReferer(targetUrl: URL, explicitRef?: string): string {
  if (explicitRef && isSafeExternalHttpUrl(explicitRef)) return explicitRef;
  const h = targetUrl.hostname.toLowerCase();
  if (h.includes("damitv.st") || h.includes("ondemand.st")) return "https://ondemand.st/";
  if (h.includes("ehgembxe.cfd") || h.includes("shoewiki.click")) return "https://bintv-sources.pages.dev/";
  if (h.includes("taifood-blog.asia") || h.includes("ppv.st")) return "https://taifood-blog.asia/";
  return `${targetUrl.origin}/`;
}

const sanitizeSportsUa = (incomingUa?: string): string => {
  if (incomingUa && incomingUa.includes("Mozilla/") && !/HeadlessChrome|PhantomJS|Puppeteer/i.test(incomingUa)) {
    return incomingUa;
  }
  return DEFAULT_UA;
};

async function handleSportsHls(req: Request, url: URL): Promise<Response> {
  try {
    const result = await handleSportsHlsRequest(req.headers.get("user-agent"), url);
    return jsonResponse(
      result.body,
      result.status,
      result.cacheControl ? { "Cache-Control": result.cacheControl } : {}
    );
  } catch {
    return jsonResponse({ success: false, streams: [] });
  }
}

function decloakMpegTsBytes(bytes: Uint8Array): { bytes: Uint8Array; isTs: boolean } {
  if (bytes.length < 188) return { bytes, isTs: false };
  if (bytes[0] === 0x47 && (bytes.length < 376 || bytes[188] === 0x47)) {
    return { bytes, isTs: true };
  }
  const scanLimit = Math.min(bytes.length - 377, 1024);
  for (let i = 1; i <= scanLimit; i++) {
    if (bytes[i] === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47) {
      const alignedLen = Math.floor((bytes.length - i) / 188) * 188;
      if (alignedLen >= 188) {
        return { bytes: bytes.subarray(i, i + alignedLen), isTs: true };
      }
    }
  }
  return { bytes, isTs: false };
}

async function handleStreamProxy(req: Request, url: URL): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...CORS_HEADERS,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-DTK, Accept, Range",
      },
    });
  }

  const targetRaw = (url.searchParams.get("url") || "").trim();
  const explicitRef = (url.searchParams.get("ref") || "").trim();
  const explicitDtk = (url.searchParams.get("dtk") || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
  const explicitUaRaw = (url.searchParams.get("ua") || "").replace(/[\r\n]/g, "").trim().slice(0, 240);
  if (!isSafeExternalHttpUrl(targetRaw)) {
    return new Response("Invalid proxy URL", { status: 400, headers: CORS_HEADERS });
  }

  try {
    const targetUrl = new URL(targetRaw);
    const referer = getEffectiveReferer(targetUrl, explicitRef);
    const ua = explicitUaRaw || sanitizeSportsUa(req.headers.get("user-agent") || undefined);
    const headers: Record<string, string> = {
      "User-Agent": ua,
      Accept: req.headers.get("accept") || "*/*",
    };
    const isDamitvProxySeg =
      targetUrl.hostname.includes("damitv.st") && targetUrl.pathname.includes("/live-hls/proxy");
    if (isDamitvProxySeg) {
      headers.Referer = `${targetUrl.origin}/`;
      headers.Origin = targetUrl.origin;
    } else if (
      explicitRef ||
      targetUrl.hostname.includes("damitv.st") ||
      targetUrl.hostname.includes("ondemand.st") ||
      targetUrl.hostname.includes("taifood-blog.asia") ||
      targetUrl.hostname.includes("ppv.st") ||
      targetUrl.hostname.includes("ehgembxe.cfd") ||
      targetUrl.hostname.includes("shoewiki.click")
    ) {
      headers.Referer = referer;
    }
    if (!isDamitvProxySeg && (targetUrl.hostname.includes("damitv.st") || targetUrl.hostname.includes("ondemand.st"))) {
      headers.Origin = targetUrl.origin;
    } else if (targetUrl.hostname.includes("taifood-blog.asia") || targetUrl.hostname.includes("ppv.st")) {
      headers.Origin = "https://taifood-blog.asia";
    }
    const rangeHeader = req.headers.get("range");
    if (rangeHeader) headers.Range = rangeHeader;
    const dtkHeader = req.headers.get("x-dtk") || explicitDtk;
    if (dtkHeader) headers["X-DTK"] = dtkHeader;
    const reqCt = req.headers.get("content-type");
    if (reqCt && req.method !== "GET" && req.method !== "HEAD") {
      headers["Content-Type"] = reqCt;
    }

    let reqBody: ArrayBuffer | undefined;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const bodyBuf = await req.arrayBuffer().catch(() => null);
      if (bodyBuf && bodyBuf.byteLength > 0) {
        reqBody = bodyBuf;
      }
    }

    let currentUrl = targetRaw;
    let currentMethod = req.method;
    let currentHeaders: Record<string, string> = { ...headers };
    let upstreamRes: Response | null = null;

    const isMediaSegReq = /\.(ts|m4s|mp4|m4a|aac|key)(\?|$)/i.test(targetUrl.pathname);
    const hopTimeoutMs = isMediaSegReq ? 12000 : 8500;

    for (let hop = 0; hop < 5; hop++) {
      if (!isSafeExternalHttpUrl(currentUrl)) {
        return new Response("Blocked unsafe URL", { status: 403, headers: CORS_HEADERS });
      }
      const hopRes = await fetchWithTimeout(
        currentUrl,
        {
          method: currentMethod,
          headers: currentHeaders,
          body: currentMethod !== "GET" && currentMethod !== "HEAD" ? reqBody : undefined,
          redirect: "manual",
        },
        hopTimeoutMs
      );
      if (hopRes.status >= 300 && hopRes.status < 400) {
        const location = hopRes.headers.get("location");
        hopRes.body?.cancel().catch(() => {});
        if (!location) {
          upstreamRes = hopRes;
          break;
        }
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isSafeExternalHttpUrl(nextUrl)) {
          return new Response("Blocked unsafe redirect", { status: 403, headers: CORS_HEADERS });
        }
        if (new URL(nextUrl).hostname !== new URL(currentUrl).hostname) {
          currentHeaders = {
            "User-Agent": ua,
            Accept: "*/*",
            ...(explicitRef ? { Referer: explicitRef } : {}),
            ...(rangeHeader ? { Range: rangeHeader } : {}),
          };
        }
        if (hopRes.status === 301 || hopRes.status === 302 || hopRes.status === 303) {
          currentMethod = "GET";
        }
        currentUrl = nextUrl;
        continue;
      }
      upstreamRes = hopRes;
      break;
    }

    if (!upstreamRes) {
      return new Response("Stream proxy redirect limit", { status: 502, headers: CORS_HEADERS });
    }

    if (!upstreamRes.ok) {
      upstreamRes.body?.cancel().catch(() => {});
      if (targetRaw.toLowerCase().includes(".m3u")) {
        markIptvStreamDead(targetRaw);
      }
      return new Response("Upstream stream unavailable", {
        status: upstreamRes.status >= 400 ? upstreamRes.status : 502,
        headers: CORS_HEADERS,
      });
    }

    const finalTargetUrl = new URL(currentUrl);
    const finalPathLower = finalTargetUrl.pathname.toLowerCase();
    const contentType = (upstreamRes.headers.get("content-type") || "application/octet-stream").toLowerCase();
    const isPlaylist =
      contentType.includes("mpegurl") ||
      finalPathLower.endsWith(".m3u8") ||
      finalPathLower.endsWith(".m3u");

    const isUpstreamSportsHost = (h: string) => {
      const lower = h.toLowerCase();
      return (
        lower.includes("damitv.st") ||
        lower.includes("ondemand.st") ||
        lower.includes("taifood-blog.asia") ||
        lower.includes("ppv.st") ||
        lower.includes("ehgembxe.cfd") ||
        lower.includes("shoewiki.click")
      );
    };

    const forwardExtraParamsForUrl = (segAbsUrl: string) => {
      let extra = "";
      try {
        const segHost = new URL(segAbsUrl).hostname.toLowerCase();
        if (segHost.includes("damitv.st")) {
          extra += `&ref=${encodeURIComponent(`https://${segHost}/`)}`;
        } else if (segHost === finalTargetUrl.hostname.toLowerCase() || isUpstreamSportsHost(segHost)) {
          if (explicitRef) {
            extra += `&ref=${encodeURIComponent(explicitRef)}`;
          } else if (segHost.includes("ondemand.st") || isUpstreamSportsHost(finalTargetUrl.hostname)) {
            extra += `&ref=${encodeURIComponent(referer)}`;
          }
        }
      } catch {}
      if (explicitDtk) extra += `&dtk=${encodeURIComponent(explicitDtk)}`;
      if (explicitUaRaw) extra += `&ua=${encodeURIComponent(explicitUaRaw)}`;
      return extra;
    };

    const rewritePlaylistBody = (playlistText: string, basePlaylistUrl: string) => {
      return playlistText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
              try {
                const abs = new URL(uri, basePlaylistUrl).toString();
                if (!isSafeExternalHttpUrl(abs)) return `URI="${uri}"`;
                return `URI="/api/stream-proxy?url=${encodeURIComponent(abs)}${forwardExtraParamsForUrl(abs)}"`;
              } catch {
                return `URI="${uri}"`;
              }
            });
          }
          try {
            const abs = new URL(trimmed, basePlaylistUrl).toString();
            if (!isSafeExternalHttpUrl(abs)) return line;
            return `/api/stream-proxy?url=${encodeURIComponent(abs)}${forwardExtraParamsForUrl(abs)}`;
          } catch {
            return line;
          }
        })
        .join("\n");
    };

    if (isPlaylist && upstreamRes.ok) {
      const playlistText = (await upstreamRes.text()).replace(/^\uFEFF/, "");
      if (!playlistText.trimStart().startsWith("#EXTM3U") && !playlistText.trimStart().startsWith("#EXT-X-")) {
        markIptvStreamDead(targetRaw);
        return new Response("Invalid HLS playlist", { status: 502, headers: CORS_HEADERS });
      }
      const basePlaylistUrl = upstreamRes.url || currentUrl;
      return new Response(rewritePlaylistBody(playlistText, basePlaylistUrl), {
        status: upstreamRes.status,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          ...CORS_HEADERS,
        },
      });
    }

    const isSportsProxyOrigin =
      isUpstreamSportsHost(finalTargetUrl.hostname) ||
      finalPathLower.includes("/live-hls/proxy");
    const maybeCloakedSegment =
      upstreamRes.ok &&
      (contentType.startsWith("image/") ||
        finalPathLower.includes("/live-hls/proxy") ||
        (finalPathLower.endsWith(".ts") && isSportsProxyOrigin));

    if (maybeCloakedSegment) {
      const rawBytes = new Uint8Array(await upstreamRes.arrayBuffer());
      const headText = new TextDecoder().decode(rawBytes.subarray(0, 16)).replace(/^\uFEFF/, "").trimStart();
      if (headText.startsWith("#EXTM3U")) {
        const fullText = new TextDecoder().decode(rawBytes).replace(/^\uFEFF/, "");
        const basePlaylistUrl = upstreamRes.url || currentUrl;
        return new Response(rewritePlaylistBody(fullText, basePlaylistUrl), {
          status: upstreamRes.status,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
            "Cache-Control": "no-cache, no-store, must-revalidate",
            ...CORS_HEADERS,
          },
        });
      }
      const decloaked = decloakMpegTsBytes(rawBytes);
      return new Response(decloaked.bytes, {
        status: upstreamRes.status,
        headers: {
          "Content-Type": decloaked.isTs ? "video/mp2t" : (upstreamRes.headers.get("content-type") || "application/octet-stream"),
          "Content-Length": String(decloaked.bytes.byteLength),
          "Cache-Control": "no-cache",
          ...CORS_HEADERS,
        },
      });
    }

    if (upstreamRes.ok && contentType.includes("text/plain") && !finalPathLower.endsWith(".ts")) {
      const txt = (await upstreamRes.text()).replace(/^\uFEFF/, "");
      if (txt.trimStart().startsWith("#EXTM3U")) {
        const basePlaylistUrl = upstreamRes.url || currentUrl;
        return new Response(rewritePlaylistBody(txt, basePlaylistUrl), {
          status: upstreamRes.status,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
            "Cache-Control": "no-cache, no-store, must-revalidate",
            ...CORS_HEADERS,
          },
        });
      }
      return new Response(txt, {
        status: upstreamRes.status,
        headers: {
          "Content-Type": upstreamRes.headers.get("content-type") || "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
          ...CORS_HEADERS,
        },
      });
    }

    const isStaticAsset = /\.(js|css|woff2?|png|jpg|svg)(\?|$)/i.test(finalTargetUrl.pathname);
    const outContentType =
      finalPathLower.endsWith(".ts") && (!contentType || contentType === "application/octet-stream")
        ? "video/mp2t"
        : upstreamRes.headers.get("content-type") || "application/octet-stream";
    const resHeaders: Record<string, string> = {
      "Content-Type": outContentType,
      "Cache-Control": isStaticAsset ? "public, max-age=3600" : "no-cache",
      ...CORS_HEADERS,
    };
    const contentLen = upstreamRes.headers.get("content-length");
    if (contentLen) resHeaders["Content-Length"] = contentLen;
    const acceptRanges = upstreamRes.headers.get("accept-ranges");
    if (acceptRanges) resHeaders["Accept-Ranges"] = acceptRanges;
    const contentRange = upstreamRes.headers.get("content-range");
    if (contentRange) resHeaders["Content-Range"] = contentRange;
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch {
    if (targetRaw.toLowerCase().includes(".m3u")) {
      markIptvStreamDead(targetRaw);
    }
    return new Response("Stream proxy timeout", { status: 504, headers: CORS_HEADERS });
  }
}

async function handleImageProxy(url: URL): Promise<Response> {
  const targetRaw = (url.searchParams.get("url") || "").trim();
  if (!isSafeExternalHttpUrl(targetRaw)) {
    return new Response("Invalid image URL", { status: 400, headers: CORS_HEADERS });
  }
  try {
    const parsed = new URL(targetRaw);
    const imgRes = await fetchWithTimeout(
      targetRaw,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
          Referer: `${parsed.origin}/`,
        },
        redirect: "follow",
      },
      5500
    );
    const ct = (imgRes.headers.get("content-type") || "").toLowerCase();
    if (!imgRes.ok || (!ct.startsWith("image/") && !ct.includes("octet-stream"))) {
      imgRes.body?.cancel().catch(() => {});
      return new Response("Image unavailable", { status: 502, headers: CORS_HEADERS });
    }
    const buf = await imgRes.arrayBuffer();
    if (buf.byteLength < 32) {
      return new Response("Empty image", { status: 502, headers: CORS_HEADERS });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": ct.startsWith("image/") ? ct : "image/png",
        "Cache-Control": "public, max-age=86400, s-maxage=86400",
        ...CORS_HEADERS,
      },
    });
  } catch {
    return new Response("Image proxy timeout", { status: 504, headers: CORS_HEADERS });
  }
}

async function handleCleanStream(req: Request, url: URL): Promise<Response> {
  const embedUrl = url.searchParams.get("url") || "";
  if (!embedUrl || !isSafeExternalHttpUrl(embedUrl)) {
    return new Response("Invalid stream embed URL", { status: 400, headers: CORS_HEADERS });
  }

  const sendAutoFailoverPage = (reason: string) =>
    htmlResponse(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;color:#ccc;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;text-align:center;font-size:13px}</style></head><body><div>Switching to next working server...</div><script>try{window.parent.postMessage({type:'MOOFLIX_SPORTS_ERROR',reason:${JSON.stringify(reason)}},'*');}catch(e){}</script></body></html>`);

  try {
    const targetUrl = new URL(embedUrl);
    if (targetUrl.pathname.endsWith("/sb.html")) {
      return htmlResponse("<!doctype html><title>ok</title>");
    }

    const hostLower = targetUrl.hostname.toLowerCase();
    const isDamitvOrOndemand = hostLower.includes("damitv.st") || hostLower.includes("ondemand.st");
    const ua = sanitizeSportsUa(req.headers.get("user-agent") || undefined);
    const referer = getEffectiveReferer(targetUrl);

    const upstreamRes = await fetchWithTimeout(
      embedUrl,
      {
        headers: {
          "User-Agent": ua,
          Referer: referer,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        redirect: "follow",
      },
      6000
    );

    if (!upstreamRes.ok) {
      return sendAutoFailoverPage(`upstream_http_${upstreamRes.status}`);
    }

    let html = await upstreamRes.text();
    const trimmedLower = html.trim().toLowerCase();

    if (
      /Worker threw exception|cf-error-details|<title>\s*(403 Forbidden|502 Bad Gateway|500 Internal Server Error)/i.test(
        html
      ) ||
      trimmedLower === "access denied" ||
      trimmedLower === "stream backend unavailable" ||
      (html.length < 300 && /(stream backend unavailable|access denied)/i.test(html))
    ) {
      return sendAutoFailoverPage("upstream_unavailable");
    }

    if (embedUrl.includes("bintv-sources.pages.dev")) {
      const idParam = targetUrl.searchParams.get("id") || "";
      if (idParam) {
        try {
          const decodedUrl = decodeBase64Utf8(idParam);
          if (decodedUrl.startsWith("http")) {
            const probeRes = await fetchWithTimeout(
              decodedUrl,
              {
                headers: { "User-Agent": ua, Referer: "https://bintv-sources.pages.dev/" },
                redirect: "follow",
              },
              2800
            );
            if (!probeRes.ok) {
              return sendAutoFailoverPage(`bintv_worker_${probeRes.status}`);
            }
            const probeText = (await probeRes.text()).slice(0, 600);
            if (/(stream backend unavailable|access denied|channel offline|stream offline)/i.test(probeText)) {
              return sendAutoFailoverPage("bintv_backend_unavailable");
            }
          }
        } catch {
          return sendAutoFailoverPage("bintv_worker_unreachable");
        }
        html = html.replace(/var encoded\s*=\s*[^;]+;/g, `var encoded = "${idParam}";`);
      }
    }

    html = html.replace(/isSandboxed\(\)\s*\{return this\.#pe\}/g, "isSandboxed(){return false}");
    html = html.replace(/this\.#s\.isSandboxed\(\)/g, "false");
    html = html.replace(/showSandboxWarningOverlay\(\)\s*\{/g, "showSandboxWarningOverlay(){return;");
    html = html.replace(
      /#be\(\)\s*\{const e=document\.createElement\("div"\);e\.id="sbxwo"/g,
      '#be(){return;const e=document.createElement("div");e.id="sbxwo"'
    );

    if (isDamitvOrOndemand) {
      // Neutralize upstream domain-lock/anti-devtools head script while preserving window._dtkQ for /papi/extract-url
      html = html.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (full, body) => {
        if (
          body &&
          body.length > 8000 &&
          body.length < 35000 &&
          body.includes("0xfa0") &&
          body.includes("0x7b")
        ) {
          return `<script>window._dtkQ=function(){try{var e=document.querySelector('meta[name="dtk"]'),c=e&&e.getAttribute("content");return c&&c.indexOf("<")<0?"?dtk="+encodeURIComponent(c):"";}catch(x){return "";}};</script>`;
        }
        return full;
      });
    }

    const isTaifood = hostLower.includes("taifood-blog.asia") || hostLower.includes("ppv.st");
    if (isDamitvOrOndemand || isTaifood || hostLower.includes("shoewiki.click") || hostLower.includes("ehgembxe.cfd")) {
      // Proxy relative script/css assets via /api/stream-proxy so mobile ISPs never block /js/* or /css/*
      html = html.replace(
        /(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])(\/(?!\/|api\/)[^"']+)(["'])/gi,
        (_m, p1, relPath, p3) =>
          `${p1}/api/stream-proxy?url=${encodeURIComponent(targetUrl.origin + relPath)}&ref=${encodeURIComponent(referer)}${p3}`
      );
    }

    const proxyHookHosts = JSON.stringify([
      "ondemand.st",
      "damitv.st",
      "ppv.st",
      "ehgembxe.cfd",
      "shoewiki.click",
      "taifood-blog.asia",
    ]);

    const virtualEmbedPath = targetUrl.pathname + targetUrl.search + targetUrl.hash;
    const streamProxyShield = `
${isDamitvOrOndemand || isTaifood || hostLower.includes("shoewiki.click") || hostLower.includes("ehgembxe.cfd") ? "" : `<base href="${targetUrl.origin}/">`}
<meta name="referrer" content="no-referrer">
<style>
  #sbxwo, #sberr, #sbWall, #abWall, #adContainer, #pgx7q, [id*="sbx"], .sandbox-warning, .ab-wall {
    display: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
    visibility: hidden !important;
    height: 0 !important;
    width: 0 !important;
  }
</style>
<script>
  (function() {
    try {
      window.history.replaceState(null, '', ${JSON.stringify(virtualEmbedPath)});
    } catch(e) {}

    try {
      var origDocWrite = document.write ? document.write.bind(document) : null;
      document.open = function() {
        return document;
      };
      document.write = function(markup) {
        var str = String(markup || '');
        if (str.indexOf('<script') === -1) return;
        if (origDocWrite) return origDocWrite.apply(document, arguments);
      };
      document.writeln = document.write;
      document.close = function() {};
      window.stop = function() {};
    } catch(e) {}

    try {
      window.open = function() { return null; };
      window.__nopop = true;
      window.__popDone = true;
      window.__popFired = true;
      window.__sbBlocked = false;
      window.aclib = { runPop: function() {}, runAutoTag: function() {}, runBanner: function() {} };
    } catch(e) {}

    var UPSTREAM_ORIGIN = ${JSON.stringify(targetUrl.origin)};
    var UPSTREAM_REF = ${JSON.stringify(referer)};
    var PROXY_HOSTS = ${proxyHookHosts};
    var AD_SCRIPT_RE = /(scatteramarth|wpnxiswpuyrfn|adcash|aclib|popads|popcash|propellerads|adsterra|doubleclick)/i;

    function shouldProxyUrl(raw) {
      if (!raw || typeof raw !== 'string') return false;
      if (raw.indexOf('/api/') === 0 || raw.indexOf('blob:') === 0 || raw.indexOf('data:') === 0 || raw.indexOf('about:') === 0) return false;
      try {
        var u = new URL(raw, UPSTREAM_ORIGIN);
        if (u.origin === window.location.origin) return false;
        var h = u.hostname.toLowerCase();
        for (var i = 0; i < PROXY_HOSTS.length; i++) {
          if (h === PROXY_HOSTS[i] || h.endsWith('.' + PROXY_HOSTS[i])) return true;
        }
      } catch(e) {}
      return false;
    }

    function toStreamProxy(raw) {
      try {
        var abs = new URL(raw, UPSTREAM_ORIGIN).toString();
        return '/api/stream-proxy?url=' + encodeURIComponent(abs) + '&ref=' + encodeURIComponent(UPSTREAM_REF);
      } catch(e) {
        return raw;
      }
    }

    function toCleanFrame(raw) {
      try {
        var abs = new URL(raw, UPSTREAM_ORIGIN).toString();
        return '/api/clean-stream?url=' + encodeURIComponent(abs);
      } catch(e) {
        return raw;
      }
    }

    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          var urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          if (shouldProxyUrl(urlStr)) {
            var proxied = toStreamProxy(urlStr);
            if (typeof input === 'string') return origFetch(proxied, init);
            return origFetch(new Request(proxied, input), init);
          }
        } catch(e) {}
        return origFetch(input, init);
      };
    }

    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
      var origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url) {
        var args = Array.prototype.slice.call(arguments);
        try {
          if (typeof url === 'string' && shouldProxyUrl(url)) {
            args[1] = toStreamProxy(url);
          }
        } catch(e) {}
        return origOpen.apply(this, args);
      };
    }

    try {
      var scriptDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
      if (scriptDesc && scriptDesc.set) {
        Object.defineProperty(HTMLScriptElement.prototype, 'src', {
          configurable: true,
          enumerable: true,
          get: scriptDesc.get,
          set: function(val) {
            if (typeof val === 'string' && AD_SCRIPT_RE.test(val)) {
              var self = this;
              setTimeout(function() {
                try { if (typeof self.onload === 'function') self.onload(new Event('load')); } catch(e) {}
              }, 10);
              return val;
            }
            var nextVal = val;
            if (typeof val === 'string' && shouldProxyUrl(val)) {
              nextVal = toStreamProxy(val);
            }
            return scriptDesc.set.call(this, nextVal);
          }
        });
      }
    } catch(e) {}

    try {
      var origSetAttr = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function(name, value) {
        if (this && String(name).toLowerCase() === 'src' && typeof value === 'string') {
          if (this.tagName === 'SCRIPT') {
            if (AD_SCRIPT_RE.test(value)) {
              var self = this;
              setTimeout(function() {
                try { if (typeof self.onload === 'function') self.onload(new Event('load')); } catch(e) {}
              }, 10);
              return;
            }
            if (shouldProxyUrl(value)) {
              value = toStreamProxy(value);
            }
          } else if (this.tagName === 'IFRAME' && shouldProxyUrl(value)) {
            value = toCleanFrame(value);
          }
        }
        return origSetAttr.call(this, name, value);
      };
    } catch(e) {}

    try {
      var iframeDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
      if (iframeDesc && iframeDesc.set) {
        Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
          configurable: true,
          enumerable: true,
          get: iframeDesc.get,
          set: function(val) {
            var nextVal = val;
            if (typeof val === 'string' && shouldProxyUrl(val)) {
              nextVal = toCleanFrame(val);
            }
            return iframeDesc.set.call(this, nextVal);
          }
        });
      }
    } catch(e) {}

    var reportedSportsErr = false;
    function notifySportsFail(reason) {
      if (reportedSportsErr) return;
      reportedSportsErr = true;
      var payload = { type: 'MOOFLIX_SPORTS_ERROR', reason: reason || 'stream_error' };
      try {
        window.parent.postMessage(payload, '*');
      } catch(e) {}
      try {
        if (window.top && window.top !== window.parent) {
          window.top.postMessage(payload, '*');
        }
      } catch(e) {}
    }

    window.addEventListener('DOMContentLoaded', function() {
      var didAutoStart = false;
      var tryAutoStart = function() {
        var vid = document.querySelector('video');
        var overlay = document.getElementById('bigPlayOverlay');
        if (overlay && !overlay.classList.contains('hidden')) {
          try {
            if (vid && !vid.muted) vid.muted = true;
            overlay.click();
          } catch(e) {}
        }
        if (vid && vid.readyState >= 2 && vid.paused && !didAutoStart) {
          didAutoStart = true;
          try {
            vid.muted = true;
            var p = vid.play();
            if (p && p.catch) p.catch(function(){});
          } catch(e) {}
        }
      };
      document.addEventListener('canplay', function() { tryAutoStart(); }, true);
      setTimeout(tryAutoStart, 1400);
      setTimeout(tryAutoStart, 4000);
      setTimeout(tryAutoStart, 7000);

      var checkStreamHealth = function() {
        var errBox = document.getElementById('error');
        var errVisible = errBox && window.getComputedStyle(errBox).display !== 'none';
        var vid = document.querySelector('video');
        var hasPlayingVideo = Boolean(vid && vid.readyState >= 2 && !vid.error);
        if (!hasPlayingVideo && errVisible) {
          notifySportsFail('player_error_visible');
          return;
        }
        var text = (document.body && document.body.innerText ? document.body.innerText : '').toLowerCase();
        if (!hasPlayingVideo && /(stream backend unavailable|access denied|channel offline|stream offline|no stream available|404 error|media could not be loaded)/.test(text)) {
          notifySportsFail('offline_or_not_found');
        }
      };
      var obs = new MutationObserver(checkStreamHealth);
      if (document.body) obs.observe(document.body, { childList: true, subtree: true, attributes: true });
      setTimeout(checkStreamHealth, 5000);
    });
  })();
</script>
`;

    if (html.includes("<head>")) {
      html = html.replace("<head>", "<head>" + streamProxyShield);
    } else if (html.includes("<html>")) {
      html = html.replace("<html>", "<html><head>" + streamProxyShield + "</head>");
    } else {
      html = "<head>" + streamProxyShield + "</head>" + html;
    }

    return htmlResponse(html);
  } catch {
    return sendAutoFailoverPage("clean_stream_timeout");
  }
}

async function handleDownloadProxy(url: URL): Promise<Response> {
  const targetUrl = url.searchParams.get("url") || "";
  if (!targetUrl || !targetUrl.startsWith("http")) {
    return new Response("Invalid target URL", { status: 400, headers: CORS_HEADERS });
  }

  try {
    const upstreamRes = await fetchWithTimeout(
      targetUrl,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      5500
    );

    if (!upstreamRes.ok) {
      return Response.redirect(targetUrl, 302);
    }

    let html = await upstreamRes.text();
    const baseTag = `<base href="${targetUrl}">`;
    const redThemeOverrides = `
<style id="mooflix-red-download-theme">
  :root {
    --primary: #e50914 !important;
    --primary-rgb: 229, 9, 20 !important;
    --primary-color: #e50914 !important;
    --accent: #ff2a38 !important;
    --yellow-400: #e50914 !important;
    --yellow-500: #e50914 !important;
    --amber-400: #e50914 !important;
    --amber-500: #e50914 !important;
  }
  a[href*="download"], a[download], button, .btn, [role="button"], [class*="download"] {
    background: linear-gradient(to right, #e50914, #b81d24) !important;
    color: #ffffff !important;
    border-color: #ff3844 !important;
    box-shadow: 0 4px 18px rgba(229, 9, 20, 0.4) !important;
  }
</style>`;

    if (html.includes("<head>")) {
      html = html.replace("<head>", `<head>${baseTag}${redThemeOverrides}`);
    } else {
      html = `<head>${baseTag}${redThemeOverrides}</head>` + html;
    }

    return htmlResponse(html);
  } catch {
    return Response.redirect(targetUrl, 302);
  }
}

export async function handleLiveRss(): Promise<Response> {
  const nowRfc = new Date().toUTCString();
  const today = new Date().toISOString().split("T")[0];

  const itemsXml = BLOG_POSTS.slice(0, 60)
    .map((p) => {
      const pubDate = new Date(p.publishedDate || today).toUTCString();
      const imageTag = p.coverImage
        ? `<enclosure url="${escapeXml(p.coverImage)}" type="image/jpeg" length="120000" />`
        : "";
      return `
    <item>
      <title><![CDATA[${p.title}]]></title>
      <link>${BASE_URL}/blog/${p.slug}</link>
      <guid isPermaLink="true">${BASE_URL}/blog/${p.slug}</guid>
      <category><![CDATA[${p.category}]]></category>
      <author>editorial@mooflix.online (${escapeXml(p.author)})</author>
      <description><![CDATA[${p.excerpt}]]></description>
      <pubDate>${pubDate}</pubDate>
      ${imageTag}
    </item>`;
    })
    .join("");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>MooFlix Cinema Magazine &amp; Streaming Guides</title>
    <link>${BASE_URL}</link>
    <description>Latest movie releases, TV series, live sports streams, anime watch guides, and 4K streaming tutorials on mooflix.online</description>
    <language>en-us</language>
    <lastBuildDate>${nowRfc}</lastBuildDate>
    <ttl>60</ttl>
    <atom:link href="${BASE_URL}/api/rss.xml" rel="self" type="application/rss+xml"/>
${itemsXml}
  </channel>
</rss>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=7200",
      ...CORS_HEADERS,
    },
  });
}

export async function handleLiveSitemap(env: EdgeEnv): Promise<Response> {
  const tmdbKey = env.TMDB_API_KEY || FALLBACK_TMDB_KEY;
  const today = new Date().toISOString().split("T")[0];
  const urls: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
    { loc: `${BASE_URL}/`, lastmod: today, changefreq: "daily", priority: "1.00" },
    { loc: `${BASE_URL}/movies`, lastmod: today, changefreq: "daily", priority: "0.95" },
    { loc: `${BASE_URL}/series`, lastmod: today, changefreq: "daily", priority: "0.95" },
    { loc: `${BASE_URL}/anime`, lastmod: today, changefreq: "daily", priority: "0.90" },
    { loc: `${BASE_URL}/sports`, lastmod: today, changefreq: "always", priority: "0.95" },
    { loc: `${BASE_URL}/blogs`, lastmod: today, changefreq: "daily", priority: "0.95" },
  ];

  for (const post of BLOG_POSTS) {
    urls.push({
      loc: `${BASE_URL}/blog/${post.slug}`,
      lastmod: post.publishedDate || today,
      changefreq: "weekly",
      priority: "0.88",
    });
  }

  const tmdbEndpoints = [
    `/trending/movie/day?api_key=${tmdbKey}`,
    `/trending/tv/day?api_key=${tmdbKey}`,
    `/movie/now_playing?api_key=${tmdbKey}`,
    `/tv/on_the_air?api_key=${tmdbKey}`,
  ];

  const seen = new Set<string>();
  const results = await Promise.allSettled(
    tmdbEndpoints.map((ep) =>
      fetchWithTimeout(`https://api.themoviedb.org/3${ep}`, {}, 2500).then((r) => (r.ok ? r.json() : null))
    )
  );

  results.forEach((res, idx) => {
    if (res.status !== "fulfilled" || !res.value?.results) return;
    const isTv = idx === 1 || idx === 3;
    for (const item of res.value.results) {
      if (!item?.id || item.adult) continue;
      const key = `${isTv ? "series" : "movie"}-${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push({
        loc: `${BASE_URL}/${isTv ? "series" : "movie"}/${item.id}`,
        lastmod: today,
        changefreq: "daily",
        priority: "0.85",
      });
    }
  });

  const body = urls
    .map(
      (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=7200",
      ...CORS_HEADERS,
    },
  });
}



export async function handleEdgeRequest(
  req: Request,
  env: EdgeEnv = {},
  waitUntil?: (p: Promise<unknown>) => void
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const url = new URL(req.url);
    const path = url.pathname;
    const bypass = url.searchParams.has("r") || url.searchParams.get("force") === "1";

    if (path === "/api/health" || path === "/api/ping" || path === "/health") {
      return jsonResponse({
        status: "ok",
        platform: "cloudflare-pages",
        healthy: true,
        timestamp: Date.now(),
      }, 200, { "Cache-Control": "public, max-age=10, s-maxage=15" });
    }

    if (path === "/api/vast-ad" || path === "/api/media-preroll") {
      return jsonResponse({ hasAd: false }, 200, { "Cache-Control": "public, max-age=60, s-maxage=300" });
    }
    if (path === "/api/media-ad-stream" || path === "/api/vast-beacon") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (path === "/api/player/resolve") {
      return withEdgeCache(
        req,
        () => handlePlayerResolve(url, env),
        { bypass, coalesce: true, waitUntil, forceCacheControl: "public, max-age=120, s-maxage=600, stale-while-revalidate=1800" }
      );
    }
    if (path === "/api/custom-player/stream") {
      return withEdgeCache(
        req,
        () => handleCustomPlayerStreamResolve(url, env.TMDB_API_KEY || FALLBACK_TMDB_KEY, { edgeMode: true }),
        { bypass, coalesce: true, waitUntil }
      );
    }
    if (path === "/api/custom-player/proxy") {
      return withEdgeCache(
        req,
        () => handleCustomPlayerProxy(req, url),
        { bypass, coalesce: false, waitUntil }
      );
    }
    if (path === "/api/custom-player/subtitles") {
      return withEdgeCache(
        req,
        () => handleCustomPlayerSubtitles(url, env.TMDB_API_KEY || FALLBACK_TMDB_KEY, { edgeMode: true }),
        { bypass, coalesce: true, waitUntil }
      );
    }
    if (path === "/api/player/proxy") {
      return handlePlayerProxy(req, url);
    }
    if (path === "/api/player/play4u" || path === "/api/play4u") {
      return withEdgeCache(
        req,
        () => handlePlay4u(url),
        { bypass, coalesce: true, waitUntil, forceCacheControl: "public, max-age=120, s-maxage=300, stale-while-revalidate=600" }
      );
    }

    if (path === "/api/ondemand/streams" || path === "/api/sports/streams" || path === "/api/ppv/streams") {
      return withEdgeCache(
        req,
        () => handleOndemandStreams(url, env),
        { bypass, coalesce: true, waitUntil, forceCacheControl: "public, max-age=60, s-maxage=120, stale-while-revalidate=600" }
      );
    }
    if (path === "/api/ondemand/ping" || path === "/api/sports/ping") {
      return withEdgeCache(
        req,
        async () => {
          try {
            const r = await fetchWithTimeout(
              "https://ondemand.st/papi/api/ping",
              { headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" } },
              3000
            );
            if (r.ok) return jsonResponse(await r.json(), 200, { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=120" });
          } catch {}
          return jsonResponse({ success: true, timestamp: Math.floor(Date.now() / 1000) }, 200, { "Cache-Control": "public, max-age=30, s-maxage=30" });
        },
        { coalesce: true, waitUntil }
      );
    }

    if (path === "/api/ppv/vods") {
      return withEdgeCache(
        req,
        async () => {
          try {
            const r = await fetchWithTimeout(
              "https://api.ppv.st/api/vods",
              { headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" } },
              4000
            );
            if (r.ok) return jsonResponse(await r.json(), 200, { "Cache-Control": "public, max-age=60, s-maxage=180, stale-while-revalidate=600" });
            return jsonResponse({ error: "Failed to fetch VODs" }, r.status);
          } catch {
            return jsonResponse({ error: "PPV VODs unreachable" }, 502);
          }
        },
        { coalesce: true, waitUntil }
      );
    }
    if (path.startsWith("/api/ppv/vods/")) {
      const vodId = path.replace("/api/ppv/vods/", "");
      return withEdgeCache(
        req,
        async () => {
          try {
            const r = await fetchWithTimeout(
              `https://api.ppv.st/api/vods/${encodeURIComponent(vodId)}`,
              { headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" } },
              4000
            );
            return jsonResponse(await r.json(), r.status, {
              "Cache-Control": r.ok ? "public, max-age=120, s-maxage=300, stale-while-revalidate=600" : "no-store",
            });
          } catch {
            return jsonResponse({ error: "Failed to fetch VOD details" }, 502);
          }
        },
        { coalesce: true, waitUntil }
      );
    }

    if (path === "/api/sports-channels") {
      return withEdgeCache(
        req,
        async () => {
          const data = await fetchStaticJson(url.origin, "/data/sports_streams.json", env);
          if (!data) return jsonResponse({ error: "Sports data not found" }, 404);
          return jsonResponse(data, 200, { "Cache-Control": "public, max-age=120, s-maxage=300, stale-while-revalidate=900" });
        },
        { coalesce: true, waitUntil }
      );
    }
    if (path === "/api/iptv/channels") {
      return withEdgeCache(
        req,
        () => handleIptvChannelsRequest(url),
        { bypass, coalesce: true, waitUntil, forceCacheControl: "public, max-age=180, s-maxage=600, stale-while-revalidate=1800" }
      );
    }

    if (path.startsWith("/api/sports-stream/")) {
      const rawSubpath = path.replace("/api/sports-stream/", "");
      const targetUrl = `https://streamed.pk/api/${rawSubpath}${url.search}`;
      return withEdgeCache(
        req,
        async () => {
          try {
            const r = await fetchWithTimeout(
              targetUrl,
              { headers: { "User-Agent": DEFAULT_UA, Referer: "https://streamed.pk/" }, redirect: "follow" },
              4500
            );
            const ct = r.headers.get("content-type") || "application/json";
            const body = await r.arrayBuffer();
            if (!r.ok || (!ct.includes("image") && !ct.includes("json") && rawSubpath.startsWith("matches"))) {
              return handleOndemandStreams(url, env);
            }
            return new Response(body, {
              status: r.status,
              headers: {
                "Content-Type": ct,
                "Cache-Control": "public, max-age=60, s-maxage=120, stale-while-revalidate=600",
                ...CORS_HEADERS,
              },
            });
          } catch {
            return jsonResponse({ error: "Stream API temporarily unavailable" }, 502);
          }
        },
        { coalesce: true, waitUntil }
      );
    }

    if (path === "/api/sports-hls") {
      return withEdgeCache(
        req,
        () => handleSportsHls(req, url),
        { bypass, coalesce: true, waitUntil, forceCacheControl: "public, max-age=30, s-maxage=60, stale-while-revalidate=120" }
      );
    }
    if (path === "/api/clean-stream" || path === "/api/sports-embed") {
      return handleCleanStream(req, url);
    }
    if (path === "/api/stream-proxy") {
      return handleStreamProxy(req, url);
    }
    if (path === "/api/image-proxy") {
      return withEdgeCache(
        req,
        () => handleImageProxy(url),
        { coalesce: false, waitUntil }
      );
    }
    if (path === "/api/download-proxy") {
      return handleDownloadProxy(url);
    }

    if (path.startsWith("/api/vidbolt/")) {
      const subpath = path.replace("/api/vidbolt", "");
      return handleVidboltProxy(req, subpath);
    }

    if (path === "/api/rss.xml") {
      return withEdgeCache(
        req,
        () => handleLiveRss(),
        { coalesce: true, waitUntil, forceCacheControl: "public, max-age=900, s-maxage=3600, stale-while-revalidate=86400" }
      );
    }
    if (path === "/api/sitemap-live.xml" || path === "/sitemap-live.xml") {
      return withEdgeCache(
        req,
        () => handleLiveSitemap(env),
        { coalesce: true, waitUntil, forceCacheControl: "public, max-age=900, s-maxage=3600, stale-while-revalidate=86400" }
      );
    }

    if (path === "/js/bundle-jw.js" || path === "/js/bundle.js" || path.startsWith("/js/wasm/")) {
      return withEdgeCache(
        req,
        async () => {
          try {
            const ua = sanitizeSportsUa(req.headers.get("user-agent") || undefined);
            const r = await fetchWithTimeout(
              `https://taifood-blog.asia${path}`,
              { headers: { "User-Agent": ua, Referer: "https://taifood-blog.asia/" } },
              6500
            );
            if (!r.ok) return new Response("/* Not found */", { status: 404 });
            const isWasm = path.endsWith(".wasm");
            return new Response(await r.arrayBuffer(), {
              status: 200,
              headers: {
                "Content-Type": isWasm ? "application/wasm" : (r.headers.get("content-type") || "application/javascript; charset=utf-8"),
                "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
                ...CORS_HEADERS,
              },
            });
          } catch {
            return new Response("/* Bundle proxy error */", { status: 502 });
          }
        },
        { coalesce: false, waitUntil }
      );
    }

    if (
      path === "/js/xk7m9p2.js" ||
      path === "/js/adgeo.js" ||
      path === "/js/hls.min.js" ||
      path === "/js/p2pml.min.js" ||
      path.startsWith("/player/")
    ) {
      return withEdgeCache(
        req,
        async () => {
          const ua = sanitizeSportsUa(req.headers.get("user-agent") || undefined);
          for (const originHost of ["https://ondemand.st", "https://damitv.st"]) {
            try {
              const r = await fetchWithTimeout(
                `${originHost}${path}${url.search}`,
                { headers: { "User-Agent": ua, Referer: `${originHost}/`, Origin: originHost } },
                7500
              );
              if (r.ok) {
                const buf = await r.arrayBuffer();
                return new Response(buf, {
                  status: r.status,
                  headers: {
                    "Content-Type": r.headers.get("content-type") || "application/javascript",
                    "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
                    ...CORS_HEADERS,
                  },
                });
              }
            } catch {}
          }
          return new Response("/* Player asset unavailable */", { status: 502 });
        },
        { coalesce: false, waitUntil }
      );
    }

    if (path.startsWith("/papi/")) {
      const ua = sanitizeSportsUa(req.headers.get("user-agent") || undefined);
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const reqBody = hasBody ? await req.arrayBuffer().catch(() => undefined) : undefined;
      const contentType = req.headers.get("content-type");
      for (const originHost of ["https://ondemand.st", "https://damitv.st"]) {
        try {
          const headers: Record<string, string> = {
            "User-Agent": ua,
            Referer: `${originHost}/`,
            Origin: originHost,
            Accept: req.headers.get("accept") || "*/*",
          };
          if (contentType) headers["Content-Type"] = contentType;
          const r = await fetchWithTimeout(
            `${originHost}${path}${url.search}`,
            {
              method: req.method,
              headers,
              body: reqBody,
            },
            7500
          );
          if (r.status !== 404 && r.status !== 502 && r.status !== 503) {
            const buf = await r.arrayBuffer();
            return new Response(buf, {
              status: r.status,
              headers: {
                "Content-Type": r.headers.get("content-type") || "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                ...CORS_HEADERS,
              },
            });
          }
        } catch {}
      }
      return jsonResponse({ error: "Sports API unavailable" }, 502);
    }

    return jsonResponse({ error: "API route not found", path }, 404);
  } catch {
    return jsonResponse(
      { ok: false, error: "Service temporarily busy. Please retry shortly." },
      503,
      { "Retry-After": "2", "Cache-Control": "no-store" }
    );
  }
}
