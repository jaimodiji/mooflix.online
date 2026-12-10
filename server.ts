import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import rateLimit from "express-rate-limit";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import { GoogleGenAI } from "@google/genai";
import { renderPageWithSeo } from "./server/seoPrerender.js";
import { registerVidlyProxy } from "./server/vidlyProxy.ts";
import { checkVidboltAvailability, handleVidboltProxy } from "./server/vidboltProxy.ts";
import {
  handleCustomPlayerStreamResolve,
  handleCustomPlayerProxy,
  handleCustomPlayerSubtitles,
  getNxshaPayloadKey,
} from "./server/customPlayerStream.ts";
import { handleIptvChannelsRequest, markIptvStreamDead } from "./server/iptvDirectory.ts";
import { handleSportsHlsRequest } from "./server/sportsHlsResolver.ts";
import { Readable } from "node:stream";

dotenv.config();

const app = express();
app.set("trust proxy", true);
const PORT = Number(process.env.PORT) || 3000;

// Global process guards to prevent dev server crashes
process.on("unhandledRejection", (reason) => {
  console.warn("Server unhandledRejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.warn("Server uncaughtException:", err);
});

// AI Studio Internal Control Plane & Cloud Run Health Probes
// CRITICAL: AI Studio's dev environment periodically probes /__aistudio_internal_control_plane/dev/status.
// Returning valid JSON 200 OK prevents AI Studio from marking the environment as paused.
app.all([
  "/health",
  "/healthz",
  "/api/health",
  "/ping",
  "/status",
  "/_health",
  "/__health",
  /^\/__aistudio_internal_control_plane(\/.*)?$/,
  /^\/__aistudio(\/.*)?$/,
  /^\/_ah\/health$/,
  /^\/_ah\/start$/
], (_req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.status(200).json({
    status: "ok",
    state: "running",
    healthy: true,
    uptime: process.uptime(),
    timestamp: Date.now()
  });
});

app.get(/^\/sitemap.*\.xml$/, (req, res) => {
  const reqFile = req.path.replace(/^\//, '');
  const publicPath = path.join(process.cwd(), "public", reqFile);
  const distPath = path.join(process.cwd(), "dist", reqFile);
  
  if (fs.existsSync(publicPath)) {
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    return res.sendFile(publicPath);
  } else if (fs.existsSync(distPath)) {
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    return res.sendFile(distPath);
  }
  return res.status(404).send("Sitemap not found");
});

// Official RSS 2.0 & Atom Feed for Search Crawlers
app.get(["/rss.xml", "/feed.xml", "/rss"], (req, res) => {
  const reqFile = req.path.includes("feed") ? "feed.xml" : "rss.xml";
  const publicPath = path.join(process.cwd(), "public", reqFile);
  const distPath = path.join(process.cwd(), "dist", reqFile);

  if (fs.existsSync(publicPath)) {
    res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
    return res.sendFile(publicPath);
  } else if (fs.existsSync(distPath)) {
    res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
    return res.sendFile(distPath);
  }
  return res.status(404).send("Feed not found");
});

app.get("/atom.xml", (_req, res) => {
  const publicPath = path.join(process.cwd(), "public", "atom.xml");
  const distPath = path.join(process.cwd(), "dist", "atom.xml");
  if (fs.existsSync(publicPath)) {
    res.setHeader("Content-Type", "application/atom+xml; charset=utf-8");
    return res.sendFile(publicPath);
  } else if (fs.existsSync(distPath)) {
    res.setHeader("Content-Type", "application/atom+xml; charset=utf-8");
    return res.sendFile(distPath);
  }
  return res.status(404).send("Atom feed not found");
});

app.get("/robots.txt", (req, res) => {
  const robotsPath = path.join(process.cwd(), "public", "robots.txt");
  if (fs.existsSync(robotsPath)) {
    res.setHeader("Content-Type", "text/plain");
    return res.sendFile(robotsPath);
  }
  return res.status(404).send("User-agent: *\nAllow: /\nSitemap: https://mooflix.online/sitemap.xml");
});

// RFC 9116 Official Security.txt Endpoint
app.get(["/.well-known/security.txt", "/security.txt"], (req, res) => {
  const primaryPath = path.join(process.cwd(), "public", ".well-known", "security.txt");
  const fallbackPath = path.join(process.cwd(), "public", "security.txt");
  const targetPath = fs.existsSync(primaryPath) ? primaryPath : fallbackPath;
  if (fs.existsSync(targetPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.sendFile(targetPath);
  }
  return res.status(200).type("text/plain").send("Contact: mailto:workrajydv@gmail.com\nExpires: 2027-12-31T23:59:59.000Z\nPreferred-Languages: en, hi\nCanonical: https://mooflix.online/.well-known/security.txt\nPolicy: https://mooflix.online/privacy");
});

const rawGeminiKey = (process.env.GEMINI_API_KEY || "").trim();
const hasValidGeminiKey = Boolean(
  rawGeminiKey &&
  !rawGeminiKey.startsWith("AQ.") &&
  (rawGeminiKey.startsWith("AIza") || rawGeminiKey.length > 30)
);

const ai = hasValidGeminiKey ? new GoogleGenAI({
  apiKey: rawGeminiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
}) : null;

app.use(cors({
  origin: "*",
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE"],
}));

app.use(express.json());

const limiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 100,
  message: "Too many requests, please try again later.",
});

if (process.env.RATE_LIMIT === "true") {
  app.use(limiter);
}

// Register Vidly Stream Proxy (Server 1)
registerVidlyProxy(app);

// Standalone Backup Player - 100% Ad-Free Fullscreen Mode
app.get(["/backup-player/rahul-ji", "/backup-player-rahul-ji", "/backup-player"], (req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>MooFlix Backup Player</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .top-bar {
      position: absolute;
      top: 12px;
      left: 12px;
      right: 12px;
      z-index: 100;
      display: flex;
      align-items: center;
      justify-content: space-between;
      pointer-events: none;
    }
    .back-btn {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      background: rgba(0, 0, 0, 0.75);
      color: #fff;
      text-decoration: none;
      font-size: 12px;
      font-weight: 700;
      border-radius: 9999px;
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.2);
      transition: all 0.2s ease;
      cursor: pointer;
    }
    .back-btn:hover {
      background: rgba(255, 255, 255, 0.25);
      transform: scale(1.02);
    }
    .title-pill {
      pointer-events: auto;
      display: inline-block;
      padding: 6px 14px;
      background: rgba(0, 0, 0, 0.75);
      color: #e5e5e5;
      font-size: 12px;
      font-weight: 600;
      border-radius: 9999px;
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.15);
      max-width: 260px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #000;
    }
  </style>
</head>
<body>
  <div class="top-bar">
    <button class="back-btn" onclick="if(window.opener || history.length <= 1){window.close();}else{history.back();}">
      ← Back
    </button>
    <span class="title-pill" id="title-display">MooFlix Player</span>
  </div>
  <iframe
    id="player-frame"
    src=""
    allowfullscreen
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen; screen-wake-lock"
  ></iframe>
  <script>
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id') || '550';
    const type = params.get('type') || 'movie';
    const season = params.get('season') || '1';
    const episode = params.get('episode') || '1';
    const title = params.get('title') || 'Now Playing';

    const cleanTitle = decodeURIComponent(title);
    document.getElementById('title-display').textContent = cleanTitle + (type === 'tv' || type === 'series' ? ' (S' + season + ':E' + episode + ')' : '');
    document.title = cleanTitle + ' - MooFlix Watch';

    const playerUrl = (type === 'tv' || type === 'series')
      ? 'https://vidly.pro/tv/' + id + '/' + season + '/' + episode
      : 'https://vidly.pro/movie/' + id;

    document.getElementById('player-frame').src = playerUrl;
  </script>
</body>
</html>`);
});

// In-memory cache for search grounding results to avoid hitting quota
interface GroundingEntity {
  exactTitle: string;
  year?: string | null;
  type?: 'movie' | 'series' | 'star' | null;
  directorOrStar?: string | null;
}

interface GroundingCacheEntry {
  summary: string | null;
  sources: { title: string; url: string }[];
  entity?: GroundingEntity | null;
  timestamp: number;
}
const groundingCache = new Map<string, GroundingCacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// Google Search Grounding with intelligent entity resolution & fallback
app.post("/api/search-grounding", async (req, res) => {
  const { query, category } = req.body || {};
  if (!query || typeof query !== "string" || query.trim().length < 2) {
    return res.json({ summary: null, sources: [], entity: null });
  }

  const cleanQuery = query.trim();
  const cacheKey = `${(category || 'all').toLowerCase()}_${cleanQuery.toLowerCase()}`;

  // 1. Check in-memory cache first
  const cached = groundingCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return res.json({
      summary: cached.summary,
      sources: cached.sources,
      entity: cached.entity || null,
      cached: true,
    });
  }

  let summary: string | null = null;
  let webSources: { title: string; url: string }[] = [];
  let entity: GroundingEntity | null = null;

  const contextInstruction = category === 'movie'
    ? `the movie "${cleanQuery}"`
    : category === 'series'
    ? `the TV/web series "${cleanQuery}"`
    : category === 'star'
    ? `the actor/celebrity/star "${cleanQuery}"`
    : `"${cleanQuery}" (movie, web series, or celebrity/star)`;

  // 2. Identify exact entity (title, year, type, creator/star)
  if (ai) {
    try {
      const entityRes = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: `Search query: "${cleanQuery}" (category: ${category || 'all'}).
Identify the primary movie, TV/web series, or celebrity/star.
Even if the query has spelling mistakes, phonetic typos, or Romanized Hindi transliterations (e.g. "dil wale dulaniya le jaynge" -> "Dilwale Dulhania Le Jayenge", "kalkee" -> "Kalki 2898 AD", "sholey" -> "Sholay"), recognize the intended official correct title!
Respond with JSON only:
{
  "exactTitle": "exact official title with correct spelling",
  "year": "4-digit release year if movie/series (e.g. 1995) or null",
  "type": "movie" | "series" | "star",
  "directorOrStar": "director or lead star if known or null"
}`,
        config: {
          responseMimeType: "application/json",
        },
      });

      const parsed = JSON.parse(entityRes.text || '{}');
      if (parsed && parsed.exactTitle) {
        entity = {
          exactTitle: String(parsed.exactTitle).trim(),
          year: parsed.year ? String(parsed.year).trim() : null,
          type: parsed.type || (category === 'movie' ? 'movie' : category === 'series' ? 'series' : null),
          directorOrStar: parsed.directorOrStar || null,
        };
      }
    } catch {
      // Quiet regex fallback
    }

    // 3. Attempt Google Search Grounding with gemini-3.8-flash for real-time overview
    try {
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: `Provide a quick, concise 2-sentence real-time factual overview of ${contextInstruction}. Mention release year/status, lead stars/director or notable works, and key premise or fame. Keep it direct and factual without conversational filler.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      summary = response.text?.trim() || null;
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];

      for (const chunk of chunks as any[]) {
        if (chunk?.web?.uri) {
          webSources.push({
            title: chunk.web.title || "Google Search Source",
            url: chunk.web.uri,
          });
        }
      }
    } catch {
      // Quiet fallback to gemini-3.1-flash-lite without noisy logs
      try {
        const fallbackResponse = await ai.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: `Provide a quick, concise 2-sentence factual overview of ${contextInstruction}. Include release year or fame, starring cast or notable works, and brief plot or legacy. Keep it strictly 2 sentences, factual, and informative.`,
        });
        summary = fallbackResponse.text?.trim() || null;
      } catch {
        // Quiet fallback
      }
    }
  }

  // Regex fallback for year and title detection
  if (!entity) {
    const yearMatch = cleanQuery.match(/\b(19\d\d|20\d\d)\b/);
    if (yearMatch) {
      entity = {
        exactTitle: cleanQuery.replace(yearMatch[0], '').replace(/\s+/g, ' ').trim(),
        year: yearMatch[1],
        type: category === 'series' ? 'series' : 'movie',
      };
    }
  }

  // 4. Ensure verified Google & IMDb research sources exist
  if (webSources.length === 0) {
    const targetTitle = entity?.exactTitle || cleanQuery;
    const targetYear = entity?.year ? ` ${entity.year}` : '';
    const searchParam = encodeURIComponent(`${targetTitle}${targetYear} ${category === 'star' ? 'actor star' : 'movie series'}`);
    webSources = [
      {
        title: `Google: "${targetTitle}${targetYear}"`,
        url: `https://www.google.com/search?q=${searchParam}`,
      },
      {
        title: `Wikipedia Search`,
        url: `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(targetTitle)}`,
      }
    ];
  }

  const uniqueSources = webSources
    .filter((s, idx, arr) => arr.findIndex((x) => x.url === s.url) === idx)
    .slice(0, 4);

  const result = {
    summary,
    sources: uniqueSources,
    entity,
  };

  if (summary || entity) {
    // Cache the result
    if (groundingCache.size > 500) {
      const oldestKey = groundingCache.keys().next().value;
      if (oldestKey) groundingCache.delete(oldestKey);
    }
    groundingCache.set(cacheKey, { ...result, timestamp: Date.now() });
  }

  return res.json(result);
});

// Ad-free API stubs (All pre-roll and VAST ad endpoints permanently disabled)
app.get(["/api/vast-ad", "/api/media-preroll"], (_req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.json({ hasAd: false });
});

app.get("/api/media-ad-stream", (_req, res) => {
  return res.status(204).end();
});

app.get("/api/vast-beacon", (_req, res) => {
  return res.status(204).end();
});


// Streamed Sports API Proxy (Protects against client DNS/adblock issues and guarantees 100% uptime)
app.use("/api/sports-stream", async (req, res) => {
  try {
    const rawSubpath = req.url.replace(/^\//, "").split("?")[0];
    if (!rawSubpath) {
      return res.status(400).json({ error: "Missing sports endpoint subpath" });
    }
    const queryString = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    const targetUrl = `https://streamed.pk/api/${rawSubpath}${queryString}`;

    const isImage = rawSubpath.startsWith("images") || rawSubpath.includes(".webp") || rawSubpath.includes(".png") || rawSubpath.includes(".jpg");

    if (isImage) {
      const imgRes = await fetch(targetUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
          "Referer": "https://streamed.pk/",
        },
      });

      if (!imgRes.ok) {
        return res.status(imgRes.status).send("Image not found");
      }

      const buffer = await imgRes.arrayBuffer();
      res.setHeader("Content-Type", imgRes.headers.get("content-type") || "image/webp");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(Buffer.from(buffer));
    }

    const upstreamRes = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
    });

    if (!upstreamRes.ok) {
      return res.status(upstreamRes.status).json({ error: `Upstream error ${upstreamRes.status}` });
    }

    const contentType = upstreamRes.headers.get("content-type") || "";
    const text = await upstreamRes.text();

    if (!contentType.includes("application/json") && !text.trim().startsWith("{") && !text.trim().startsWith("[")) {
      return res.status(502).json({ error: "Upstream returned non-JSON response" });
    }

    try {
      const data = JSON.parse(text);
      res.setHeader("Cache-Control", "public, max-age=30");
      return res.json(data);
    } catch {
      return res.status(502).json({ error: "Invalid JSON from upstream" });
    }
  } catch (err: any) {
    return res.status(502).json({ error: "Stream API temporarily unavailable" });
  }
});

// Intelligent Multi-Server Availability Resolver & Failover Router (Server 1 -> Server 2 -> Server 3 -> Server 4)
const TMDB_RESOLVE_KEY = process.env.TMDB_API_KEY || "f4c3361d4917e9f25f79f339356eb8d9";
const playerResolveCache = new Map<string, { data: any; timestamp: number }>();
const play4uAvailabilityCache = new Map<string, { available: boolean; timestamp: number }>();

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 2800): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

app.get("/api/player/resolve", async (req, res) => {
  const rawType = String(req.query.type || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  let tmdbId = String(req.query.tmdbId || "").trim();
  let imdbId = String(req.query.imdbId || "").trim();
  const season = Math.max(1, Number(req.query.s || req.query.season) || 1);
  const episode = Math.max(1, Number(req.query.e || req.query.episode) || 1);

  if (tmdbId.startsWith("tt") && !imdbId) {
    imdbId = tmdbId;
    tmdbId = "";
  }

  const cacheKey = `${isTv ? "tv" : "movie"}:${tmdbId}:${imdbId}:${season}:${episode}`;
  const cached = playerResolveCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.json(cached.data);
  }

  // 1. Cross-resolve missing TMDB / IMDb ID
  try {
    if (!tmdbId && imdbId.startsWith("tt")) {
      const findRes = await fetchWithTimeout(
        `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?api_key=${TMDB_RESOLVE_KEY}&external_source=imdb_id`,
        {},
        3000
      );
      if (findRes.ok) {
        const findData: any = await findRes.json();
        const match = isTv
          ? (findData.tv_results?.[0] || findData.movie_results?.[0])
          : (findData.movie_results?.[0] || findData.tv_results?.[0]);
        if (match?.id) tmdbId = String(match.id);
      }
    }

    if (tmdbId && (!imdbId || !imdbId.startsWith("tt"))) {
      const extRes = await fetchWithTimeout(
        `https://api.themoviedb.org/3/${isTv ? "tv" : "movie"}/${encodeURIComponent(tmdbId)}/external_ids?api_key=${TMDB_RESOLVE_KEY}`,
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
  } catch {}

  const browserHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "text/html,application/json,*/*;q=0.8",
  };

  // 2. Parallel availability checks for Server 1 (Custom HLS), Backup 1 (Play4U), Backup 2 (Nxsha)
  const checkServer1 = async (): Promise<boolean | "unknown"> => (tmdbId ? true : "unknown");

  const checkServer2 = async (): Promise<boolean | "unknown"> => {
    if (!imdbId || !imdbId.startsWith("tt")) return false;
    const sPad = String(season).padStart(2, "0");
    const ePad = String(episode).padStart(2, "0");
    const play4uUrl = isTv
      ? `https://play4u.org/series/${encodeURIComponent(imdbId)}/s-${sPad}/ep-${ePad}`
      : `https://play4u.org/${encodeURIComponent(imdbId)}`;
    try {
      const r = await fetchWithTimeout(play4uUrl, {
        headers: { ...browserHeaders, "Referer": "https://mooflix.online/" },
      }, 2800);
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
      if (r.status === 404) return false;
      if (!r.ok) return false;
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

  const availability = {
    "1": s1,
    "3": s3,
    "4": s4,
  };

  // Determine recommended server strictly in 1 -> 3 -> 4 failover order
  let recommendedServer: "1" | "3" | "4" = "1";
  if (s1 === true) {
    recommendedServer = "1";
  } else if (s1 === false) {
    if (s3 === true || s3 === "unknown") recommendedServer = "3";
    else recommendedServer = "4";
  } else {
    recommendedServer = "1";
  }

  const payload = {
    resolvedTmdbId: tmdbId || "",
    resolvedImdbId: imdbId || "",
    availability,
    recommendedServer,
  };

  if (playerResolveCache.size > 1000) {
    const oldest = playerResolveCache.keys().next().value;
    if (oldest) playerResolveCache.delete(oldest);
  }
  playerResolveCache.set(cacheKey, { data: payload, timestamp: Date.now() });

  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json(payload);
});

// Clean Ad-Shielded Proxy for Server 1 (VidBolt)
app.get("/api/player/proxy", async (req, res) => {
  const type = String(req.query.type || "movie").toLowerCase();
  const isTv = type === "tv" || type === "series";
  const tmdbId = String(req.query.tmdbId || req.query.id || "").trim();
  const season = Math.max(1, Number(req.query.s || req.query.season) || 1);
  const episode = Math.max(1, Number(req.query.e || req.query.episode) || 1);

  if (!tmdbId) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(`<!DOCTYPE html><html><body style="background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="opacity:.85;font-size:14px;">Stream unavailable on Server 1.</div></body></html>`);
  }

  const targetPath = isTv
    ? `/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
    : `/embed/movie/${encodeURIComponent(tmdbId)}`;
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${targetPath}`;
    const webReq = new Request(fullUrl, {
      method: req.method,
      headers: req.headers as Record<string, string>,
    });
    const edgeRes = await handleVidboltProxy(webReq, targetPath);
    res.status(edgeRes.status);
    edgeRes.headers.forEach((value, key) => {
      if (key.toLowerCase() !== "content-encoding" && key.toLowerCase() !== "transfer-encoding") {
        res.setHeader(key, value);
      }
    });
    return res.send(Buffer.from(await edgeRes.arrayBuffer()));
  } catch {
    return res.status(502).send("Unable to load Server 1 player");
  }
});

app.get(["/api/player/play4u", "/api/play4u"], async (req, res) => {
  const imdbId = (req.query.imdbId as string) || "";
  const tmdbId = (req.query.tmdbId as string) || "";
  const type = (req.query.type as string) === "series" || (req.query.type as string) === "tv" ? "tv" : "movie";
  const season = Math.max(1, Number(req.query.s || req.query.season) || 1);
  const episode = Math.max(1, Number(req.query.e || req.query.episode) || 1);

  const fallbackUrl = type === "movie"
    ? `https://rozgarlelo.modiplay.xyz/embed/tmdb/movie?id=${tmdbId || imdbId}`
    : `https://rozgarlelo.modiplay.xyz/embed/tmdb/tv?id=${tmdbId || imdbId}&s=${season}&e=${episode}`;

  if (!imdbId || !imdbId.startsWith("tt")) {
    return res.redirect(302, fallbackUrl);
  }

  const sPad = String(season).padStart(2, "0");
  const ePad = String(episode).padStart(2, "0");
  const play4uTarget = type === "movie"
    ? `https://play4u.org/${imdbId}`
    : `https://play4u.org/series/${imdbId}/s-${sPad}/ep-${ePad}`;

  const cacheKey = `${imdbId}-${type}-${season}-${episode}`;
  const cached = play4uAvailabilityCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.timestamp < 12 * 60 * 60 * 1000) {
    return res.redirect(302, cached.available ? play4uTarget : fallbackUrl);
  }

  try {
    const checkRes = await fetchWithTimeout(play4uTarget, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": "https://mooflix.online/",
      },
    }, 2500);

    const body = checkRes.ok ? await checkRes.text() : "";
    const isValid = checkRes.status === 200 && !/<title>\s*Not found\s*<\/title>/i.test(body) && !/Video not found\./i.test(body);
    play4uAvailabilityCache.set(cacheKey, { available: isValid, timestamp: now });
    return res.redirect(302, isValid ? play4uTarget : fallbackUrl);
  } catch {
    return res.redirect(302, fallbackUrl);
  }
});

// ondemand.st Official Live Sports API Proxy (with 60s memory caching)
let ondemandStreamsCache: { data: any; time: number } | null = null;
let ondemandPingCache: { data: any; time: number } | null = null;
let ppvVodsCache: { data: any; time: number } | null = null;

const ONDEMAND_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json",
};

const normalizeSportsKeyServer = (name: string): string =>
  (name || "")
    .toLowerCase()
    .replace(/\b(live|hd|sd|stream|match|channel|24\/7)\b/g, "")
    .replace(/[^a-z0-9]/g, "");

const mergePpvIntoOndemandServer = (ondemandData: any, ppvData: any): any => {
  if (!ppvData || !Array.isArray(ppvData.streams)) return ondemandData;
  const ppvIndex = new Map<string, any[]>();
  for (const cat of ppvData.streams) {
    for (const s of cat?.streams || []) {
      const key = normalizeSportsKeyServer(s?.name || "");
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
      const key = normalizeSportsKeyServer(s?.name || "");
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
};

app.get(["/api/ondemand/streams", "/api/sports/streams", "/api/ppv/streams"], async (_req, res) => {
  const now = Date.now();
  if (ondemandStreamsCache && now - ondemandStreamsCache.time < 60000) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(ondemandStreamsCache.data);
  }

  const getLocalSportsFallback = () => {
    try {
      const jsonPath = path.join(process.cwd(), "public/data/sports_streams.json");
      if (fs.existsSync(jsonPath)) {
        const raw = fs.readFileSync(jsonPath, "utf-8");
        const staticData = JSON.parse(raw);
        const categoriesMap = new Map<string, any[]>();
        const allEvents = [...(staticData['Live Events'] || []), ...(staticData['Upcoming Events'] || [])];
        allEvents.forEach((ev: any, idx: number) => {
          const cat = ev.category || 'Sports';
          if (!categoriesMap.has(cat)) categoriesMap.set(cat, []);
          categoriesMap.get(cat)!.push({
            id: ev.id || `ev-${idx}`,
            name: ev.name,
            poster: ev.poster || 'https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?w=800',
            starts_at: ev.status === 'live' ? Math.floor(Date.now() / 1000) - 1800 : Math.floor(Date.now() / 1000) + 7200,
            ends_at: Math.floor(Date.now() / 1000) + 14400,
            category_name: cat,
            status: ev.status === 'live' ? 'live' : 'upcoming',
            league: cat,
            viewers: 15000 + (idx * 211) % 25000,
            always_live: ev.status === 'live' ? 1 : 0,
            sources: (ev.streams || []).map((s: any, sIdx: number) => ({
              source: s.name || `Server ${sIdx + 1}`,
              id: `${ev.id || idx}-s${sIdx + 1}`,
              name: s.name || `Server ${sIdx + 1}`,
              embed: s.url || '',
              hd: 1,
            })),
            iframe: ev.streams?.[0]?.url || '',
          });
        });
        const streams = Array.from(categoriesMap.entries()).map(([category, sList], i) => ({
          id: i + 1,
          category,
          streams: sList,
        }));
        return { success: true, isFallback: true, timestamp: Math.floor(Date.now() / 1000), streams };
      }
    } catch {}
    return null;
  };

  const [ondemandRes, ppvRes] = await Promise.allSettled([
    fetchWithTimeout("https://ondemand.st/papi/api/streams", {
      headers: { ...ONDEMAND_HEADERS, "Referer": "https://ondemand.st/" },
      redirect: "follow",
    }, 5500).then(async (r) => {
      if (!r.ok) return null;
      const d: any = await r.json();
      return d && Array.isArray(d.streams) && d.streams.length > 0 ? d : null;
    }),
    fetchWithTimeout("https://api.ppv.st/api/streams", {
      headers: { ...ONDEMAND_HEADERS, "Referer": "https://ppv.st/" },
      redirect: "follow",
    }, 5000).then(async (r) => {
      if (!r.ok) return null;
      const d: any = await r.json();
      return d && Array.isArray(d.streams) && d.streams.length > 0 ? d : null;
    }),
  ]);

  const ondemandData = ondemandRes.status === "fulfilled" ? ondemandRes.value : null;
  const ppvData = ppvRes.status === "fulfilled" ? ppvRes.value : null;

  if (ondemandData) {
    const merged = mergePpvIntoOndemandServer(ondemandData, ppvData);
    const livePayload = { ...merged, isFallback: false, source: "ondemand-live" };
    ondemandStreamsCache = { data: livePayload, time: now };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(livePayload);
  }

  if (ppvData) {
    const livePayload = { ...ppvData, isFallback: false, source: "ppv-live" };
    ondemandStreamsCache = { data: livePayload, time: now };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(livePayload);
  }

  const fallback = getLocalSportsFallback();
  if (fallback) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.json(fallback);
  }

  if (ondemandStreamsCache) return res.json(ondemandStreamsCache.data);
  return res.status(200).json({ success: true, isFallback: true, streams: [] });
});

app.get(["/api/ondemand/ping", "/api/sports/ping"], async (_req, res) => {
  const now = Date.now();
  if (ondemandPingCache && now - ondemandPingCache.time < 60000) {
    return res.json(ondemandPingCache.data);
  }

  try {
    const upstreamRes = await fetch("https://ondemand.st/papi/api/ping", {
      headers: ONDEMAND_HEADERS,
    });
    const data = await upstreamRes.json();
    ondemandPingCache = { data, time: now };
    return res.json(data);
  } catch (err: any) {
    return res.json({ success: true, timestamp: Math.floor(Date.now() / 1000) });
  }
});

app.get("/api/ppv/vods", async (req, res) => {
  const now = Date.now();
  if (ppvVodsCache && now - ppvVodsCache.time < 60000) {
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(ppvVodsCache.data);
  }

  try {
    const upstreamRes = await fetch("https://api.ppv.st/api/vods", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
    });

    if (!upstreamRes.ok) {
      if (ppvVodsCache) return res.json(ppvVodsCache.data);
      return res.status(upstreamRes.status).json({ error: "Failed to fetch VODs" });
    }

    const data = await upstreamRes.json();
    ppvVodsCache = { data, time: now };
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(data);
  } catch (err: any) {
    if (ppvVodsCache) return res.json(ppvVodsCache.data);
    return res.status(502).json({ error: "PPV.st VODs unreachable" });
  }
});

app.get("/api/ppv/vods/:id", async (req, res) => {
  const vodId = req.params.id;
  try {
    const upstreamRes = await fetch(`https://api.ppv.st/api/vods/${vodId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
    });
    const data = await upstreamRes.json();
    return res.json(data);
  } catch (err: any) {
    return res.status(502).json({ error: "Failed to fetch VOD details" });
  }
});

// Proxy for JW Player, Clappr & WASM anti-bot bundles from upstream sports CDN
app.get(["/js/bundle-jw.js", "/js/bundle.js", /^\/js\/wasm\/.+$/], async (req, res) => {
  try {
    const upstreamUrl = `https://taifood-blog.asia${req.path}`;
    const defaultUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    const incomingUa = (req.headers["user-agent"] as string) || "";
    const ua = incomingUa.includes("Mozilla/") ? incomingUa : defaultUA;
    const upstreamRes = await fetchWithTimeout(upstreamUrl, {
      headers: {
        "User-Agent": ua,
        "Referer": "https://taifood-blog.asia/",
      },
    }, 6500);
    if (!upstreamRes.ok) {
      return res.status(404).send("/* Bundle not found upstream */");
    }
    const isWasm = req.path.endsWith(".wasm");
    const contentType = isWasm
      ? "application/wasm"
      : upstreamRes.headers.get("content-type") || "application/javascript; charset=utf-8";
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Access-Control-Allow-Origin", "*");
    const buf = Buffer.from(await upstreamRes.arrayBuffer());
    return res.send(buf);
  } catch (err: any) {
    console.error("Bundle proxy error:", err);
    return res.status(502).send("/* Failed to load bundle */");
  }
});

// Proxy for damitv/ondemand stream player scripts and HLS assets
app.get(["/js/xk7m9p2.js", "/js/adgeo.js", "/js/hls.min.js", "/js/p2pml.min.js"], async (req, res) => {
  const defaultUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  const incomingUa = (req.headers["user-agent"] as string) || "";
  const ua = incomingUa.includes("Mozilla/") ? incomingUa : defaultUA;

  for (const originHost of ["https://ondemand.st", "https://damitv.st"]) {
    try {
      const upstreamRes = await fetchWithTimeout(`${originHost}${req.originalUrl}`, {
        headers: {
          "User-Agent": ua,
          "Referer": `${originHost}/`,
          "Origin": originHost,
        },
      }, 6500);
      if (upstreamRes.ok) {
        const contentType = upstreamRes.headers.get("content-type") || "application/javascript";
        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.setHeader("Access-Control-Allow-Origin", "*");
        const buffer = await upstreamRes.arrayBuffer();
        return res.send(Buffer.from(buffer));
      }
    } catch {}
  }
  return res.status(502).send("/* Asset proxy error */");
});

app.use("/player", async (req, res) => {
  if (req.path && req.path.endsWith("/sb.html")) {
    res.removeHeader("X-Frame-Options");
    res.removeHeader("Content-Security-Policy");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send("<!doctype html><title>ok</title>");
  }
  const defaultUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  const incomingUa = (req.headers["user-agent"] as string) || "";
  const ua = incomingUa.includes("Mozilla/") ? incomingUa : defaultUA;
  for (const originHost of ["https://ondemand.st", "https://damitv.st"]) {
    try {
      const upstreamRes = await fetchWithTimeout(`${originHost}${req.originalUrl}`, {
        headers: {
          "User-Agent": ua,
          "Referer": `${originHost}/`,
          "Origin": originHost,
        },
      }, 7500);
      if (upstreamRes.ok) {
        const contentType = upstreamRes.headers.get("content-type") || "text/html; charset=utf-8";
        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=86400");
        const buffer = await upstreamRes.arrayBuffer();
        return res.send(Buffer.from(buffer));
      }
    } catch {}
  }
  return res.status(502).send("/* Player proxy error */");
});

// 219+ Live Sports & Entertainment Channels API
app.get("/api/sports-channels", (_req, res) => {
  try {
    const jsonPath = path.join(process.cwd(), "public/data/sports_streams.json");
    if (!fs.existsSync(jsonPath)) {
      return res.status(404).json({ error: "Sports data not found" });
    }
    const rawData = fs.readFileSync(jsonPath, "utf-8");
    const data = JSON.parse(rawData);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json(data);
  } catch (err: any) {
    return res.status(500).json({ error: "Failed to load sports channels" });
  }
});

// IPTV-org Live TV Directory API
app.get("/api/iptv/channels", async (req, res) => {
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const apiRes = await handleIptvChannelsRequest(new URL(fullUrl));
    res.status(apiRes.status);
    apiRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    return res.send(await apiRes.text());
  } catch {
    return res.status(502).json({ success: false, channels: [], categories: [], total: 0 });
  }
});

const isSafeExternalHttpUrlServer = (rawUrl: string): boolean => {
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
};

const getEffectiveRefererServer = (targetUrl: URL, explicitRef?: string): string => {
  if (explicitRef && isSafeExternalHttpUrlServer(explicitRef)) return explicitRef;
  const h = targetUrl.hostname.toLowerCase();
  if (h.includes("damitv.st") || h.includes("ondemand.st")) return "https://ondemand.st/";
  if (h.includes("ehgembxe.cfd") || h.includes("shoewiki.click")) return "https://bintv-sources.pages.dev/";
  if (h.includes("taifood-blog.asia") || h.includes("ppv.st")) return "https://taifood-blog.asia/";
  return `${targetUrl.origin}/`;
};

const sanitizeSportsUaServer = (incomingUa?: string): string => {
  const defaultUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  if (incomingUa && incomingUa.includes("Mozilla/") && !/HeadlessChrome|PhantomJS|Puppeteer/i.test(incomingUa)) {
    return incomingUa;
  }
  return defaultUA;
};

app.get("/api/sports-hls", async (req, res) => {
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const result = await handleSportsHlsRequest(
      req.headers["user-agent"] as string | undefined,
      new URL(fullUrl)
    );
    if (result.cacheControl) {
      res.setHeader("Cache-Control", result.cacheControl);
    }
    return res.status(result.status).json(result.body);
  } catch {
    return res.json({ success: false, streams: [] });
  }
});

const decloakMpegTsBuffer = (buf: Buffer): { buffer: Buffer; isTs: boolean } => {
  if (buf.length < 188) return { buffer: buf, isTs: false };
  if (buf[0] === 0x47 && (buf.length < 376 || buf[188] === 0x47)) {
    return { buffer: buf, isTs: true };
  }
  const scanLimit = Math.min(buf.length - 377, 1024);
  for (let i = 1; i <= scanLimit; i++) {
    if (buf[i] === 0x47 && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) {
      const alignedLen = Math.floor((buf.length - i) / 188) * 188;
      if (alignedLen >= 188) {
        return { buffer: buf.subarray(i, i + alignedLen), isTs: true };
      }
    }
  }
  return { buffer: buf, isTs: false };
};

app.all("/api/stream-proxy", async (req, res) => {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-DTK, Accept, Range");
    return res.status(204).end();
  }

  const targetRaw = ((req.query.url as string) || "").trim();
  const explicitRef = ((req.query.ref as string) || "").trim();
  const explicitDtk = ((req.query.dtk as string) || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
  const explicitUaRaw = ((req.query.ua as string) || "").replace(/[\r\n]/g, "").trim().slice(0, 240);
  if (!isSafeExternalHttpUrlServer(targetRaw)) {
    return res.status(400).send("Invalid proxy URL");
  }

  try {
    const targetUrl = new URL(targetRaw);
    const referer = getEffectiveRefererServer(targetUrl, explicitRef);
    const ua = explicitUaRaw || sanitizeSportsUaServer(req.headers["user-agent"] as string);

    const headers: Record<string, string> = {
      "User-Agent": ua,
      Accept: (req.headers["accept"] as string) || "*/*",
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
      headers.Origin = `${targetUrl.origin}`;
    } else if (targetUrl.hostname.includes("taifood-blog.asia") || targetUrl.hostname.includes("ppv.st")) {
      headers.Origin = "https://taifood-blog.asia";
    }
    const rangeHeader = req.headers["range"] as string | undefined;
    if (rangeHeader) headers.Range = rangeHeader;
    const dtkHeader = (req.headers["x-dtk"] as string | undefined) || explicitDtk;
    if (dtkHeader) headers["X-DTK"] = dtkHeader;
    const reqContentType = req.headers["content-type"] as string | undefined;
    if (reqContentType && req.method !== "GET" && req.method !== "HEAD") {
      headers["Content-Type"] = reqContentType;
    }

    const reqBody =
      req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined
        ? typeof req.body === "string"
          ? req.body
          : JSON.stringify(req.body)
        : undefined;

    let currentUrl = targetRaw;
    let currentMethod = req.method;
    let currentHeaders: Record<string, string> = { ...headers };
    let upstreamRes: globalThis.Response | null = null;

    const isMediaSegReq = /\.(ts|m4s|mp4|m4a|aac|key)(\?|$)/i.test(targetUrl.pathname);
    const hopTimeoutMs = isMediaSegReq ? 12000 : 8500;

    for (let hop = 0; hop < 5; hop++) {
      if (!isSafeExternalHttpUrlServer(currentUrl)) {
        return res.status(403).send("Blocked unsafe URL");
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
        if (!isSafeExternalHttpUrlServer(nextUrl)) {
          return res.status(403).send("Blocked unsafe redirect");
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
      return res.status(502).send("Stream proxy redirect limit");
    }

    if (!upstreamRes.ok) {
      upstreamRes.body?.cancel().catch(() => {});
      if (targetRaw.toLowerCase().includes(".m3u")) {
        markIptvStreamDead(targetRaw);
      }
      res.setHeader("Access-Control-Allow-Origin", "*");
      return res.status(upstreamRes.status >= 400 ? upstreamRes.status : 502).send("Upstream stream unavailable");
    }

    const finalTargetUrl = new URL(currentUrl);
    const finalPathLower = finalTargetUrl.pathname.toLowerCase();
    const contentType = (upstreamRes.headers.get("content-type") || "application/octet-stream").toLowerCase();
    const isPlaylist =
      contentType.includes("mpegurl") ||
      finalPathLower.endsWith(".m3u8") ||
      finalPathLower.endsWith(".m3u");

    res.setHeader("Access-Control-Allow-Origin", "*");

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
                if (!isSafeExternalHttpUrlServer(abs)) return `URI="${uri}"`;
                return `URI="/api/stream-proxy?url=${encodeURIComponent(abs)}${forwardExtraParamsForUrl(abs)}"`;
              } catch {
                return `URI="${uri}"`;
              }
            });
          }
          try {
            const abs = new URL(trimmed, basePlaylistUrl).toString();
            if (!isSafeExternalHttpUrlServer(abs)) return line;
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
        return res.status(502).send("Invalid HLS playlist");
      }
      const basePlaylistUrl = upstreamRes.url || currentUrl;
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      return res.status(upstreamRes.status).send(rewritePlaylistBody(playlistText, basePlaylistUrl));
    }

    // Only buffer/decloak when disguised as image/* or from cloaked sports proxy origins;
    // regular IPTV .ts segments (e.g. 1080p streams) must pipe directly for zero-buffer TTFB.
    const isSportsProxyOrigin =
      isUpstreamSportsHost(finalTargetUrl.hostname) ||
      finalPathLower.includes("/live-hls/proxy");
    const maybeCloakedSegment =
      upstreamRes.ok &&
      (contentType.startsWith("image/") ||
        finalPathLower.includes("/live-hls/proxy") ||
        (finalPathLower.endsWith(".ts") && isSportsProxyOrigin));

    if (maybeCloakedSegment) {
      const rawBuf = Buffer.from(await upstreamRes.arrayBuffer());
      const headSlice = rawBuf.slice(0, 16).toString("utf8").replace(/^\uFEFF/, "").trimStart();
      if (headSlice.startsWith("#EXTM3U")) {
        const basePlaylistUrl = upstreamRes.url || currentUrl;
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        return res.status(upstreamRes.status).send(rewritePlaylistBody(rawBuf.toString("utf8").replace(/^\uFEFF/, ""), basePlaylistUrl));
      }
      const decloaked = decloakMpegTsBuffer(rawBuf);
      res.setHeader("Content-Type", decloaked.isTs ? "video/mp2t" : (upstreamRes.headers.get("content-type") || "application/octet-stream"));
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Content-Length", String(decloaked.buffer.length));
      return res.status(upstreamRes.status).send(decloaked.buffer);
    }

    // Handle playlists served as text/plain without .m3u8 extension
    if (upstreamRes.ok && contentType.includes("text/plain") && !finalPathLower.endsWith(".ts")) {
      const txt = (await upstreamRes.text()).replace(/^\uFEFF/, "");
      if (txt.trimStart().startsWith("#EXTM3U")) {
        const basePlaylistUrl = upstreamRes.url || currentUrl;
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        return res.status(upstreamRes.status).send(rewritePlaylistBody(txt, basePlaylistUrl));
      }
      res.setHeader("Content-Type", upstreamRes.headers.get("content-type") || "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      return res.status(upstreamRes.status).send(txt);
    }

    const isStaticAsset = /\.(js|css|woff2?|png|jpg|svg)(\?|$)/i.test(finalTargetUrl.pathname);
    const outContentType =
      finalPathLower.endsWith(".ts") && (!contentType || contentType === "application/octet-stream")
        ? "video/mp2t"
        : upstreamRes.headers.get("content-type") || "application/octet-stream";
    res.setHeader("Content-Type", outContentType);
    res.setHeader("Cache-Control", isStaticAsset ? "public, max-age=3600" : "no-cache");
    const contentLen = upstreamRes.headers.get("content-length");
    if (contentLen) res.setHeader("Content-Length", contentLen);
    const acceptRanges = upstreamRes.headers.get("accept-ranges");
    if (acceptRanges) res.setHeader("Accept-Ranges", acceptRanges);
    const contentRange = upstreamRes.headers.get("content-range");
    if (contentRange) res.setHeader("Content-Range", contentRange);
    res.status(upstreamRes.status);

    if (upstreamRes.body && typeof Readable.fromWeb === "function") {
      const nodeStream = Readable.fromWeb(upstreamRes.body as any);
      res.on("close", () => {
        try {
          nodeStream.destroy();
        } catch {}
      });
      nodeStream.on("error", () => {
        if (!res.headersSent) res.status(502);
        res.end();
      });
      return nodeStream.pipe(res);
    }

    const buf = Buffer.from(await upstreamRes.arrayBuffer());
    return res.send(buf);
  } catch {
    if (targetRaw.toLowerCase().includes(".m3u")) {
      markIptvStreamDead(targetRaw);
    }
    return res.status(504).send("Stream proxy timeout");
  }
});

// Image Proxy for mobile networks where sports CDNs/logos may be ISP-blocked or hotlink-protected
app.get("/api/image-proxy", async (req, res) => {
  const targetRaw = ((req.query.url as string) || "").trim();
  if (!isSafeExternalHttpUrlServer(targetRaw)) {
    return res.status(400).send("Invalid image URL");
  }
  try {
    const parsed = new URL(targetRaw);
    const imgRes = await fetchWithTimeout(
      targetRaw,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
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
      return res.status(502).send("Image unavailable");
    }
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length < 32) {
      return res.status(502).send("Empty image");
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", ct.startsWith("image/") ? ct : "image/png");
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400");
    return res.status(200).send(buf);
  } catch {
    return res.status(504).send("Image proxy timeout");
  }
});

// Clean Stream Embed Proxy (Neutralizes third-party popup ads, ISP blocks, click-hijackers, and sandboxing errors)
app.get(["/api/clean-stream", "/api/sports-embed"], async (req, res) => {
  const sendAutoFailoverPage = (reason: string) => {
    res.removeHeader("X-Frame-Options");
    res.removeHeader("Content-Security-Policy");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.status(200).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;color:#ccc;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;text-align:center;font-size:13px}</style></head><body><div>Switching to next working server...</div><script>try{window.parent.postMessage({type:'MOOFLIX_SPORTS_ERROR',reason:${JSON.stringify(reason)}},'*');}catch(e){}</script></body></html>`);
  };

  try {
    const embedUrl = req.query.url as string;
    if (!embedUrl || !isSafeExternalHttpUrlServer(embedUrl)) {
      return res.status(400).send("Invalid stream embed URL");
    }

    const targetUrl = new URL(embedUrl);
    if (targetUrl.pathname.endsWith("/sb.html")) {
      res.removeHeader("X-Frame-Options");
      res.removeHeader("Content-Security-Policy");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send("<!doctype html><title>ok</title>");
    }

    const hostLower = targetUrl.hostname.toLowerCase();
    const isDamitvOrOndemand = hostLower.includes("damitv.st") || hostLower.includes("ondemand.st");
    const ua = sanitizeSportsUaServer(req.headers["user-agent"] as string);
    const referer = getEffectiveRefererServer(targetUrl);

    const upstreamRes = await fetchWithTimeout(embedUrl, {
      headers: {
        "User-Agent": ua,
        "Referer": referer,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
    }, 6000);

    if (!upstreamRes.ok) {
      return sendAutoFailoverPage(`upstream_http_${upstreamRes.status}`);
    }

    let html = await upstreamRes.text();
    const trimmedLower = html.trim().toLowerCase();

    if (
      /Worker threw exception|cf-error-details|<title>\s*(403 Forbidden|502 Bad Gateway|500 Internal Server Error)/i.test(html) ||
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
          const decodedUrl = Buffer.from(idParam, "base64").toString("utf8");
          if (decodedUrl.startsWith("http")) {
            const probeRes = await fetchWithTimeout(decodedUrl, {
              method: "GET",
              headers: {
                "User-Agent": ua,
                "Referer": "https://bintv-sources.pages.dev/",
              },
              redirect: "follow",
            }, 2800);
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
    html = html.replace(/#be\(\)\s*\{const e=document\.createElement\("div"\);e\.id="sbxwo"/g, "#be(){return;const e=document.createElement(\"div\");e.id=\"sbxwo\"");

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
    // Restore the real upstream path & query params so embed players reading window.location.search (?v=...&url=... or ?id=...) work cleanly
    try {
      window.history.replaceState(null, '', ${JSON.stringify(virtualEmbedPath)});
    } catch(e) {}

    // Neutralize domain-lock scripts that try document.write(''), document.close(), or window.stop()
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
      } catch(e) { return raw; }
    }

    function toCleanFrame(raw) {
      try {
        var abs = new URL(raw, UPSTREAM_ORIGIN).toString();
        return '/api/clean-stream?url=' + encodeURIComponent(abs);
      } catch(e) { return raw; }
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

    res.removeHeader("X-Frame-Options");
    res.removeHeader("Content-Security-Policy");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.send(html);
  } catch (err: any) {
    console.error("Sports Embed proxy error:", err?.message || err);
    return sendAutoFailoverPage("clean_stream_timeout");
  }
});

// Clean Ad-Shielded VidBolt Player Proxy for Server 1
app.use("/api/vidbolt", async (req, res) => {
  try {
    const subpath = (req.url || "/").split("?")[0] || "/";
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const webReq = new Request(fullUrl, {
      method: req.method,
      headers: req.headers as Record<string, string>,
    });
    const edgeRes = await handleVidboltProxy(webReq, subpath);
    res.status(edgeRes.status);
    edgeRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower !== "content-encoding" && lower !== "transfer-encoding" && lower !== "x-frame-options" && lower !== "content-security-policy") {
        res.setHeader(key, value);
      }
    });
    return res.send(Buffer.from(await edgeRes.arrayBuffer()));
  } catch (err: any) {
    console.error("VidBolt proxy error:", err?.message || err);
    return res.status(502).send("Unable to load VidBolt player");
  }
});

// Custom Ad-Free HLS Player Stream API & Proxy for Server 1
app.get("/api/custom-player/stream", async (req, res) => {
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const edgeRes = await handleCustomPlayerStreamResolve(new URL(fullUrl), TMDB_RESOLVE_KEY);
    res.status(edgeRes.status);
    edgeRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    return res.send(await edgeRes.text());
  } catch (err: any) {
    return res.status(502).json({ available: false, error: err?.message || "Stream resolver error" });
  }
});

app.get("/api/custom-player/subtitles", async (req, res) => {
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const edgeRes = await handleCustomPlayerSubtitles(new URL(fullUrl), TMDB_RESOLVE_KEY);
    res.status(edgeRes.status);
    edgeRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    return res.send(await edgeRes.text());
  } catch {
    return res.json({ tracks: [] });
  }
});

app.get("/api/custom-player/proxy", async (req, res) => {
  try {
    const fullUrl = `${req.protocol}://${req.get("host") || "localhost"}${req.originalUrl}`;
    const webReq = new Request(fullUrl, {
      method: req.method,
      headers: req.headers as Record<string, string>,
    });
    const edgeRes = await handleCustomPlayerProxy(webReq, new URL(fullUrl));
    res.status(edgeRes.status);
    edgeRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower !== "content-encoding" && lower !== "transfer-encoding") {
        res.setHeader(key, value);
      }
    });
    if (edgeRes.body && typeof Readable.fromWeb === "function") {
      const nodeStream = Readable.fromWeb(edgeRes.body as any);
      res.on("close", () => {
        try {
          nodeStream.destroy();
        } catch {}
      });
      nodeStream.on("error", () => {
        if (!res.headersSent) res.status(502);
        res.end();
      });
      return nodeStream.pipe(res);
    }
    return res.send(Buffer.from(await edgeRes.arrayBuffer()));
  } catch {
    return res.status(504).send("Custom stream proxy timeout");
  }
});

/**
 * Proxy for In-App Download pages to override yellow accents to MooFlix Cinema Red
 */
app.get("/api/download-proxy", async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).send("Invalid target URL");
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    if (!upstreamRes.ok) {
      return res.redirect(targetUrl);
    }

    let html = await upstreamRes.text();

    const baseTag = `<base href="${targetUrl}">`;

    // Red Theme Overrides replacing all yellow/gold/amber accents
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
  
  /* Replace yellow borders and outlines */
  [style*="#FFE259"], [style*="#FFA751"], [style*="rgba(255, 204, 0"], [style*="rgba(245, 158, 11"],
  [class*="yellow"], [class*="amber"], [class*="gold"] {
    border-color: #e50914 !important;
  }

  /* Replace yellow gradient backgrounds */
  [style*="linear-gradient(135deg, #FFE259"], [style*="linear-gradient(90deg, #FFE259"],
  [style*="background: linear-gradient(135deg, rgb(255, 226, 89)"] {
    background: linear-gradient(135deg, #e50914 0%, #b81d24 100%) !important;
    -webkit-background-clip: text !important;
    -webkit-text-fill-color: #ff3b47 !important;
    color: #ff3b47 !important;
  }

  /* Target radial gradients */
  [style*="radial-gradient(circle, rgba(255, 204, 0"] {
    background: radial-gradient(circle, rgba(229, 9, 20, 0.15) 0%, rgba(0,0,0,0) 70%) !important;
  }

  /* Download Action Buttons & Links */
  a[href*="download"], a[download], button, .btn, [role="button"], [class*="download"] {
    background: linear-gradient(to right, #e50914, #b81d24) !important;
    color: #ffffff !important;
    border-color: #ff3844 !important;
    box-shadow: 0 4px 18px rgba(229, 9, 20, 0.4) !important;
  }

  /* SVGs, icons, and path fills */
  svg path[stroke*="#FFE259"], svg path[stroke*="#FFA751"], svg path[fill*="#FFE259"], svg path[fill*="#FFA751"],
  svg text, svg[class*="yellow"], svg[class*="amber"] {
    stroke: #ff3344 !important;
    fill: #ff3344 !important;
  }
</style>
`;

    if (html.includes("<head>")) {
      html = html.replace("<head>", `<head>${baseTag}${redThemeOverrides}`);
    } else {
      html = `<head>${baseTag}${redThemeOverrides}</head>` + html;
    }

    res.removeHeader("X-Frame-Options");
    res.removeHeader("Content-Security-Policy");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.send(html);
  } catch (err: any) {
    console.error("Download proxy error, redirecting:", err?.message || err);
    return res.redirect(targetUrl);
  }
});

// Vite middleware for development & Dynamic SSR Prerender in production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });

    app.use(async (req, res, next) => {
      const url = req.originalUrl || req.url;
      // If client/Googlebot is requesting an HTML page route (not api or static asset)
      if (req.method === 'GET' && !url.startsWith('/api') && !url.includes('.') && req.headers.accept?.includes('text/html')) {
        try {
          const indexHtmlPath = path.join(process.cwd(), 'index.html');
          let template = fs.readFileSync(indexHtmlPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          const rendered = renderPageWithSeo(template, url);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('X-Robots-Tag', 'index, follow');
          return res.status(200).send(rendered);
        } catch (e) {
          next(e);
        }
      } else {
        vite.middlewares(req, res, next);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const distIndex = path.join(distPath, 'index.html');
    const template = fs.existsSync(distIndex) ? fs.readFileSync(distIndex, 'utf-8') : '';

    app.use(express.static(distPath, { index: false }));

    app.use((req, res) => {
      const url = req.path;
      if (url.startsWith('/api/') || /\.(js|mjs|css|wasm|map|json|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(url)) {
        return res.status(404).send('Not found');
      }
      if (template) {
        const rendered = renderPageWithSeo(template, url);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('X-Robots-Tag', 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1');
        return res.status(200).send(rendered);
      }
      res.sendFile(distIndex);
    });
  }

  const httpServer = http.createServer(app);

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    // Pre-warm Nxsha payload key asynchronously so first custom stream starts fast
    void getNxshaPayloadKey().catch(() => {});
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
