import CryptoJS from "crypto-js";

const STREAM_PRIMARY_API = "https://vidb-02at.onrender.com/api/stream";
const STREAM_BACKUP_API = "https://vidzy-0aej.onrender.com/api/stream";
const NXSHA_BASE_URL = "https://nxsha.space";
const PRIMARY_REFERER = "https://embed.filmu.in/";
const BACKUP_REFERER = "https://player.vidzee.wtf/";
const NITRO_REFERER = "https://vidout.pages.dev/";
const NXSHA_REFERER = "https://nxsha.space/";
const PLAY4U_REFERER = "https://play4u.org/";
const NO_REFERER = "none";
const GITHUB_SUB_RAW = "https://raw.githubusercontent.com/Watchout2025/api/refs/heads/main";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const ALLOWED_REFERERS = new Set([
  PRIMARY_REFERER,
  BACKUP_REFERER,
  "https://player.moonflix.website/",
  NITRO_REFERER,
  NXSHA_REFERER,
  PLAY4U_REFERER,
  NO_REFERER,
]);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
};

const LANG_LABELS: Record<string, string> = {
  eng: "English",
  en: "English",
  hin: "Hindi",
  hi: "Hindi",
  ara: "Arabic",
  ar: "Arabic",
  fra: "French",
  fr: "French",
  spa: "Spanish",
  es: "Spanish",
  por: "Portuguese",
  pt: "Portuguese",
  rus: "Russian",
  ru: "Russian",
  zho: "Chinese",
  zh: "Chinese",
  jpn: "Japanese",
  ja: "Japanese",
  kor: "Korean",
  ko: "Korean",
  ger: "German",
  de: "German",
  ita: "Italian",
  it: "Italian",
  tam: "Tamil",
  ta: "Tamil",
  tel: "Telugu",
  te: "Telugu",
  mal: "Malayalam",
  ml: "Malayalam",
  ben: "Bengali",
  bn: "Bengali",
  mar: "Marathi",
  mr: "Marathi",
  urd: "Urdu",
  ur: "Urdu",
  tur: "Turkish",
  tr: "Turkish",
  ind: "Indonesian",
  id: "Indonesian",
  tha: "Thai",
  th: "Thai",
  vie: "Vietnamese",
  vi: "Vietnamese",
  msa: "Malay",
  ms: "Malay",
};

function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (
      !h ||
      h === "localhost" ||
      h === "0.0.0.0" ||
      h === "[::1]" ||
      h === "::1" ||
      h === "::" ||
      h === "[::]" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      /^\d+$/.test(h) ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^fc00:/i.test(h) ||
      /^fd[0-9a-f]{2}:/i.test(h) ||
      /^fe80:/i.test(h) ||
      /^\[?(fc00|fd[0-9a-f]{2}|fe80|::ffff:)/i.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getSafeReferer(rawRef?: string | null): string {
  const candidate = (rawRef || "").trim();
  if (ALLOWED_REFERERS.has(candidate)) return candidate;
  return PRIMARY_REFERER;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function toProxyUrl(targetUrl: string, referer: string, extra?: { vtt?: boolean }): string {
  const params = new URLSearchParams({
    url: targetUrl,
    ref: referer,
  });
  if (extra?.vtt) params.set("vtt", "1");
  return `/api/custom-player/proxy?${params.toString()}`;
}

function getApiKeyParam(rawUrl: string): string | null {
  const match = String(rawUrl || "").match(/[?&](api_key=[^&#]+)/);
  return match ? match[1] : null;
}

function appendApiKey(rawUrl: string, apiKeyParam: string | null): string {
  if (!apiKeyParam || !/^https?:/i.test(rawUrl) || /[?&]api_key=/.test(rawUrl)) {
    return rawUrl;
  }
  const hashAt = rawUrl.indexOf("#");
  const base = hashAt === -1 ? rawUrl : rawUrl.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : rawUrl.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}${apiKeyParam}${hash}`;
}

function getMirrorVideoUrl(originalUrl: string): string | null {
  if (originalUrl.includes("bigf.bigo.sg")) {
    return originalUrl.replace("bigf.bigo.sg", "chat.imostatic.com");
  }
  if (originalUrl.includes("bigf.imostatic.com")) {
    return originalUrl.replace("bigf.imostatic.com", "chat.imostatic.com");
  }
  if (originalUrl.includes("1a-1791.com")) {
    return originalUrl.replace("1a-1791.com", "hugh.cdn.rumble.cloud");
  }
  if (originalUrl.includes("hugh.cdn.rumble.cloud")) {
    return originalUrl.replace("hugh.cdn.rumble.cloud", "1a-1791.com");
  }
  return null;
}

function srtToVtt(srt: string): string {
  const trimmed = srt.trim();
  if (trimmed.startsWith("WEBVTT")) {
    return trimmed;
  }
  const normalized = trimmed
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${normalized}\n`;
}

function detectStreamType(rawUrl: string, hintType?: string): "hls" | "mp4" {
  const hint = (hintType || "").toLowerCase();
  if (hint === "mp4") return "mp4";
  if (hint === "hls" || hint === "m3u8") return "hls";
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    if (/\.(mp4|m4v|webm|mkv)$/i.test(pathname)) {
      return "mp4";
    }
  } catch {}
  return "hls";
}

function isHevcMp4Url(rawUrl: string): boolean {
  return detectStreamType(rawUrl) === "mp4" && /\/h265\//i.test(rawUrl);
}

interface ProbeOutcome {
  ok: boolean;
  status?: number;
  referer: string;
  allowDirectCors: boolean;
  isMatroska?: boolean;
}

async function probeStreamWithReferer(
  streamUrl: string,
  referer: string,
  hintType?: string
): Promise<ProbeOutcome> {
  if (!isSafeExternalHttpUrl(streamUrl)) {
    return { ok: false, referer, allowDirectCors: false };
  }
  const streamKind = detectStreamType(streamUrl, hintType);
  try {
    const headers: Record<string, string> = {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
    };
    if (referer !== NO_REFERER) {
      headers.Referer = referer;
      headers.Origin = new URL(referer).origin;
    }
    if (streamKind === "mp4") {
      headers.Range = "bytes=0-2048";
    }
    const res = await fetchWithTimeout(
      streamUrl,
      {
        headers,
        redirect: "follow",
      },
      2800
    );
    const finalUrl = res.url || streamUrl;
    if (!isSafeExternalHttpUrl(finalUrl)) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, referer, allowDirectCors: false };
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const acao = (res.headers.get("access-control-allow-origin") || "").trim();

    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, referer, allowDirectCors: false };
    }

    const isMatroska = ct.includes("video/x-matroska") || /\.mkv(\?|$)/i.test(finalUrl);

    const mayBeDisguisedText =
      ct.includes("text/plain") ||
      ct.includes("text/html") ||
      (streamKind === "hls" && (ct.startsWith("image/") || ct.includes("javascript") || ct.includes("octet-stream")));

    if (mayBeDisguisedText) {
      const sample = (await res.text()).slice(0, 64).trimStart();
      if (!sample.startsWith("#EXTM3U")) {
        return { ok: false, status: res.status, referer, allowDirectCors: false };
      }
      return { ok: true, status: res.status, referer, allowDirectCors: acao === "*", isMatroska };
    }

    res.body?.cancel().catch(() => {});
    return { ok: true, status: res.status, referer, allowDirectCors: acao === "*", isMatroska };
  } catch {
    return { ok: false, referer, allowDirectCors: false };
  }
}

async function probePlayableUrl(streamUrl: string, referer: string): Promise<boolean> {
  const outcome = await probeStreamWithReferer(streamUrl, referer);
  return outcome.ok;
}

function jsonRes(data: unknown, status = 200, cacheControl = "no-cache"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      ...CORS_HEADERS,
    },
  });
}

interface ResolvedSource {
  id: string;
  label: string;
  quality: string;
  streamType: "hls" | "mp4";
  url: string;
  isHevc?: boolean;
}

// Dynamic public cipher key cache for nxsha.space embed API
const NXSHA_KEY_TTL_MS = 6 * 60 * 60 * 1000;
let cachedNxshaKey: { value: string; fetchedAt: number } | null = null;
let nxshaKeyPromise: Promise<string | null> | null = null;

function readEnvKey(): string {
  try {
    const g = (globalThis as any)?.process?.env?.NXSHA_EMBED_KEY;
    return typeof g === "string" ? g.trim() : "";
  } catch {
    return "";
  }
}

export async function getNxshaPayloadKey(forceRefresh = false): Promise<string | null> {
  const envKey = readEnvKey();
  if (envKey) return envKey;

  if (!forceRefresh && cachedNxshaKey && Date.now() - cachedNxshaKey.fetchedAt < NXSHA_KEY_TTL_MS) {
    return cachedNxshaKey.value;
  }
  if (forceRefresh) {
    cachedNxshaKey = null;
  }

  if (nxshaKeyPromise) return nxshaKeyPromise;

  nxshaKeyPromise = (async () => {
    try {
      const htmlRes = await fetchWithTimeout(
        `${NXSHA_BASE_URL}/embed/movie/550`,
        { headers: { "User-Agent": DEFAULT_UA, Accept: "text/html" } },
        4000
      );
      if (!htmlRes.ok) return null;
      const html = await htmlRes.text();
      // Prioritize page chunks at the tail and skip runtime/turbopack/polyfill chunks
      const rawChunks = Array.from(
        new Set(html.match(/\/_next\/static\/chunks\/[^"'\s<>]+\.js/g) || [])
      );
      const filteredChunks = rawChunks
        .filter((c) => !/(turbopack|webpack|polyfills|framework|main-app)/i.test(c))
        .reverse()
        .slice(0, 14);

      const extractKeyFromJs = (jsText: string): string | null => {
        const idx = jsText.indexOf("AES.decrypt(");
        if (idx === -1) return null;
        const snippet = jsText.slice(Math.max(0, idx - 240), idx + 80);
        const match = snippet.match(/["']([a-f0-9]{32,128})["']/i);
        return match ? match[1] : null;
      };

      const nestedSet = new Set<string>();
      for (let i = 0; i < filteredChunks.length; i += 5) {
        const batch = filteredChunks.slice(i, i + 5);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800)
              .then((r) => (r.ok ? r.text() : ""))
              .catch(() => "")
          )
        );
        for (const body of bodies) {
          const found = extractKeyFromJs(body);
          if (found) {
            cachedNxshaKey = { value: found, fetchedAt: Date.now() };
            return found;
          }
          for (const m of body.match(/static\/chunks\/[a-z0-9_-]+\.js/gi) || []) {
            const path = `/_next/${m}`;
            if (!rawChunks.includes(path)) nestedSet.add(path);
          }
        }
      }

      const nestedChunks = Array.from(nestedSet).reverse().slice(0, 10);
      for (let i = 0; i < nestedChunks.length; i += 5) {
        const batch = nestedChunks.slice(i, i + 5);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800)
              .then((r) => (r.ok ? r.text() : ""))
              .catch(() => "")
          )
        );
        for (const body of bodies) {
          const found = extractKeyFromJs(body);
          if (found) {
            cachedNxshaKey = { value: found, fetchedAt: Date.now() };
            return found;
          }
        }
      }
    } catch {}
    return null;
  })().finally(() => {
    nxshaKeyPromise = null;
  });

  return nxshaKeyPromise;
}

function encryptNxshaPayload(payload: Record<string, unknown>, key: string): string {
  const stamped = {
    ...payload,
    _req_ts: Date.now(),
    _req_salt: Math.random().toString(36).substring(2, 12),
  };
  return CryptoJS.AES.encrypt(JSON.stringify(stamped), key)
    .toString()
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function decryptNxshaHash(hashStr: string, key: string): any | null {
  if (!hashStr) return null;
  try {
    let b64 = hashStr.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const raw = CryptoJS.AES.decrypt(b64, key).toString(CryptoJS.enc.Utf8);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    delete parsed._req_ts;
    delete parsed._req_salt;
    return parsed;
  } catch {
    return null;
  }
}

function scoreNxshaCandidate(label: string, rawUrl: string): number {
  const lower = label.toLowerCase();
  let score = 0;
  if (!isHevcMp4Url(rawUrl)) score += 200;
  if (/\b(hindi|hin)\b|हिन्दी|हिंदी/i.test(lower)) score += 120;
  else if (/\b(multi|dual)\b/i.test(lower)) score += 80;
  else if (/\b(original|english|eng)\b/i.test(lower)) score += 50;
  else if (!/(russian|french|arabic|ptbr|turkish|spanish|tamil|telugu|kannada|malayalam|bengali|punjabi)/i.test(lower)) {
    score += 35;
  } else {
    score -= 20;
  }

  if (lower.includes("1080")) score += 25;
  else if (lower.includes("720")) score += 20;
  else if (lower.includes("2160") || lower.includes("4k")) score += 12;
  else if (lower.includes("480")) score += 8;
  else if (lower.includes("360")) score += 4;
  return score;
}

function sourceLanguagePriority(src: ResolvedSource): number {
  const id = src.id.toLowerCase();
  const label = src.label.toLowerCase();
  if (id === "nitro" || id === "nitro-hls") return 10;
  if (id.startsWith("nx-nitro")) return 9;
  if (/\bnitro\b/i.test(label) && !id.includes("orion")) return 8;
  if (id.startsWith("play4u")) {
    return /\b(hindi|hin|multi|dual)\b/i.test(label) ? 7 : 6;
  }
  if (/\b(hindi|hin)\b|हिन्दी|हिंदी/i.test(label)) return 4;
  if (/\b(multi|dual)\b/i.test(label) || id.startsWith("nx-icemango") || id.startsWith("nitro-")) {
    return 3;
  }
  if (/\b(english|eng|original)\b/i.test(label) || id.startsWith("fast-hd") || id.startsWith("backup-hd")) {
    return 2;
  }
  if (/(tamil|telugu|kannada|malayalam|bengali|punjabi|russian|french|arabic|spanish|turkish|ptbr)/i.test(label)) {
    return 0;
  }
  return 1;
}

function formatNxshaLabel(provider: string, rawLabel?: string, rawQuality?: string): string {
  const clean = (rawLabel || rawQuality || "")
    .replace(/\s*-\s*\[NX\]/gi, "")
    .replace(/\b(nxsha|play4u)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (provider === "purstream") {
    return clean.includes("1080") ? "Adaptive 1080p • Multi-Audio" : "Adaptive HD • Multi-Audio";
  }
  if (provider === "icemango") {
    return "Multi-Audio HLS (HD)";
  }
  if (provider === "nitro") {
    const cleaned = clean.replace(/^[^|]+\|\s*/i, "").trim();
    return cleaned ? `Nitro HD • ${cleaned}` : "Nitro HD • Multi-Audio";
  }
  if (provider === "watchout") {
    return clean ? `Stream HLS • ${clean}` : "Stream HLS • Multi";
  }
  if (provider === "vixolity") {
    return clean ? `Fast HLS • ${clean}` : "Fast HLS • HD";
  }
  if (provider === "ophim") {
    return clean ? `Global HLS • ${clean}` : "Global HLS • HD";
  }
  if (provider === "castle") {
    return clean ? `Cloud HD • ${clean}` : "Cloud HD • HLS";
  }
  if (provider === "mahalala") {
    return clean ? `Direct MP4 • ${clean}` : "Direct MP4 • HD";
  }
  if (provider === "streamflix") {
    return clean ? `Fast MP4 • ${clean}` : "Fast MP4 • HD";
  }
  if (provider === "hdhub4u") {
    return clean ? `Direct HD MP4 • ${clean}` : "Direct HD MP4";
  }
  if (provider === "k4khdhub") {
    return clean ? `Ultra MP4 • ${clean}` : "Ultra MP4 • HD";
  }
  return clean || "Adaptive HD Stream";
}

function isNxshaUrlCompatible(
  rawUrl: string,
  isTv: boolean,
  tmdbId: string,
  season: number,
  episode: number
): boolean {
  try {
    const pathname = new URL(rawUrl).pathname;
    const isMoviePath = /\/movies\/\d+/i.test(pathname);
    const isTvPath = /\/(?:tv|series)\/\d+/i.test(pathname);
    if (isTv && isMoviePath) return false;
    if (!isTv && isTvPath) return false;

    const idMatch = pathname.match(/\/(?:movies|tv|series|animes\/tv|animes\/movies)\/(\d+)(?:[-/]|$)/i);
    if (idMatch && idMatch[1] && /^\d+$/.test(tmdbId) && idMatch[1] !== String(tmdbId)) {
      return false;
    }

    if (isTv) {
      const seMatch = pathname.match(/\/S0*(\d+)\/E0*(\d+)(?:\/|$)/i);
      if (seMatch) {
        if (Number(seMatch[1]) !== season || Number(seMatch[2]) !== episode) {
          return false;
        }
      }
    }
  } catch {}
  return true;
}

async function resolveNxshaSources(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number,
  imdbId: string
): Promise<ResolvedSource[]> {
  let activeKey = await getNxshaPayloadKey();
  if (!activeKey) return [];

  const providers: Array<{ scraper: string; preferRef: string; fallbackRef: string; maxPick: number }> = [
    { scraper: "nitro", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 3 },
    { scraper: "icemango", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "purstream", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 2 },
    { scraper: "watchout", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "vixolity", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "ophim", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "castle", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 4 },
    { scraper: "mahalala", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 3 },
    { scraper: "streamflix", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 2 },
    { scraper: "hdhub4u", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 3 },
    { scraper: "k4khdhub", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 3 },
  ];

  const embedReferer = isTv
    ? `${NXSHA_BASE_URL}/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
    : `${NXSHA_BASE_URL}/embed/movie/${encodeURIComponent(tmdbId)}`;

  const queryProvider = async (
    cfg: { scraper: string; preferRef: string; fallbackRef: string; maxPick: number },
    key: string
  ): Promise<{ sources: ResolvedSource[]; decryptFailed: boolean }> => {
    const q = encodeURIComponent(
      encryptNxshaPayload(
        {
          ex_lang: false,
          provider: cfg.scraper,
          tmdbId,
          imdb_id: imdbId || undefined,
          type: isTv ? "tv" : "movie",
          season,
          episode,
        },
        key
      )
    );
    const res = await fetchWithTimeout(
      `${NXSHA_BASE_URL}/api/sources?q=${q}`,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: embedReferer,
          Accept: "application/json",
        },
      },
      4200
    );
    if (!res.ok) return { sources: [], decryptFailed: false };
    const json: any = await res.json();
    if (!json?._hash) return { sources: [], decryptFailed: false };
    const decrypted = decryptNxshaHash(json._hash, key);
    if (!decrypted) {
      return { sources: [], decryptFailed: true };
    }
    if (decrypted?.tmdbId && /^\d+$/.test(String(decrypted.tmdbId)) && String(decrypted.tmdbId) !== String(tmdbId)) {
      return { sources: [], decryptFailed: false };
    }
    if (decrypted?.type) {
      const returnedIsTv = String(decrypted.type).toLowerCase() === "tv";
      if (returnedIsTv !== isTv) {
        return { sources: [], decryptFailed: false };
      }
    }
    const rawList: any[] = Array.isArray(decrypted?.sources) ? decrypted.sources : [];
    const usable = rawList.filter(
      (s) =>
        s &&
        typeof s.url === "string" &&
        !s.isEmbed &&
        String(s.type || "").toLowerCase() !== "embed" &&
        isSafeExternalHttpUrl(s.url.trim()) &&
        isNxshaUrlCompatible(s.url.trim(), isTv, tmdbId, season, episode)
    );
    if (usable.length === 0) return { sources: [], decryptFailed: false };

    const ordered = [...usable]
      .sort(
        (a, b) =>
          scoreNxshaCandidate(String(b.label || b.quality || ""), b.url) -
          scoreNxshaCandidate(String(a.label || a.quality || ""), a.url)
      )
      .slice(0, cfg.maxPick);

    const probed = await Promise.all(
      ordered.map(async (item, idx) => {
        const rawUrl = item.url.trim();
        const kind = detectStreamType(rawUrl, item.type);
        let probe = await probeStreamWithReferer(rawUrl, cfg.preferRef, item.type);
        if (!probe.ok && cfg.fallbackRef !== cfg.preferRef) {
          probe = await probeStreamWithReferer(rawUrl, cfg.fallbackRef, item.type);
        }
        if (!probe.ok) return null;

        const label = formatNxshaLabel(cfg.scraper, item.label, item.quality);
        const canDirectMp4 = kind === "mp4" && (probe.allowDirectCors || probe.referer === NO_REFERER);
        const canDirectHls = kind === "hls" && probe.allowDirectCors && probe.referer === NO_REFERER;
        const finalUrl =
          canDirectMp4 || canDirectHls ? rawUrl : toProxyUrl(rawUrl, probe.referer);

        return {
          id: `nx-${cfg.scraper}-${idx}`,
          label,
          quality: String(item.quality || item.label || "HD")
            .replace(/\s*-\s*\[NX\]/gi, "")
            .replace(/\b(nxsha|play4u)\b/gi, "")
            .trim() || "HD",
          streamType: kind,
          isHevc: isHevcMp4Url(rawUrl) || Boolean(probe.isMatroska),
          url: finalUrl,
        } as ResolvedSource;
      })
    );

    return {
      sources: probed.filter((x): x is ResolvedSource => Boolean(x)),
      decryptFailed: false,
    };
  };

  let settled = await Promise.allSettled(providers.map((cfg) => queryProvider(cfg, activeKey!)));
  const needsKeyRefresh = settled.some(
    (item) => item.status === "fulfilled" && item.value.decryptFailed
  );
  if (needsKeyRefresh) {
    const refreshedKey = await getNxshaPayloadKey(true);
    if (refreshedKey && refreshedKey !== activeKey) {
      activeKey = refreshedKey;
      settled = await Promise.allSettled(providers.map((cfg) => queryProvider(cfg, activeKey!)));
    }
  }

  const results: ResolvedSource[] = [];
  for (const item of settled) {
    if (item.status === "fulfilled" && item.value.sources.length > 0) {
      results.push(...item.value.sources);
    }
  }
  return results;
}

async function probeNitroCandidate(
  candidateUrl: string,
  id: string,
  label: string,
  quality: string
): Promise<ResolvedSource | null> {
  const cleanUrl = candidateUrl.trim();
  if (!cleanUrl || cleanUrl.includes("#") || !isSafeExternalHttpUrl(cleanUrl)) {
    return null;
  }

  const probeBatch = async (batch: Array<{ url: string; ref: string }>): Promise<ResolvedSource | null> => {
    const outcomes = await Promise.all(
      batch.map(async (attempt) => {
        const kind = detectStreamType(attempt.url);
        const outcome = await probeStreamWithReferer(attempt.url, attempt.ref, kind);
        return { attempt, kind, outcome };
      })
    );
    const hit = outcomes.find((item) => item.outcome.ok);
    if (!hit) return null;

    const canDirectMp4 =
      hit.kind === "mp4" && (hit.outcome.allowDirectCors || hit.outcome.referer === NO_REFERER);
    const finalUrl = canDirectMp4
      ? hit.attempt.url
      : toProxyUrl(hit.attempt.url, hit.outcome.referer);

    return {
      id,
      label,
      quality,
      streamType: hit.kind,
      isHevc: isHevcMp4Url(hit.attempt.url),
      url: finalUrl,
    };
  };

  const primaryHit = await probeBatch([
    { url: cleanUrl, ref: NITRO_REFERER },
    { url: cleanUrl, ref: NO_REFERER },
  ]);
  if (primaryHit) return primaryHit;

  const mirrorUrl = getMirrorVideoUrl(cleanUrl);
  if (mirrorUrl && isSafeExternalHttpUrl(mirrorUrl)) {
    return probeBatch([
      { url: mirrorUrl, ref: NO_REFERER },
      { url: mirrorUrl, ref: NITRO_REFERER },
    ]);
  }
  return null;
}

async function resolveNitroSources(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<ResolvedSource[]> {
  try {
    if (isTv) {
      const seasonRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/tv/${encodeURIComponent(tmdbId)}/S${season}.json`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500
      );
      if (!seasonRes.ok) return [];
      const seasonMap: any = await seasonRes.json();
      const candidate = seasonMap?.[String(episode)];
      if (typeof candidate !== "string") return [];
      const probed = await probeNitroCandidate(candidate, "nitro", "Nitro • Multi-Audio", "Multi-Audio");
      return probed ? [probed] : [];
    }

    const [hlsText, orionText] = await Promise.all([
      fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500
      )
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => ""),
      fetchWithTimeout(
        `${GITHUB_SUB_RAW}/orion/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500
      )
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => ""),
    ]);

    const rawCandidates: Array<{ url: string; id: string; label: string; quality: string }> = [];
    const seenRaw = new Set<string>();
    const addCandidate = (raw: string, id: string, label: string, quality: string) => {
      const trimmed = raw.trim();
      if (!trimmed || seenRaw.has(trimmed)) return;
      seenRaw.add(trimmed);
      rawCandidates.push({ url: trimmed, id, label, quality });
    };

    if (hlsText) addCandidate(hlsText, "nitro-hls", "Nitro • Multi-Audio", "Multi-Audio");
    if (orionText) addCandidate(orionText, "nitro-orion", "Orion 4K • Multi-Audio", "4K Multi-Audio");

    if (rawCandidates.length === 0) return [];
    const settled = await Promise.all(
      rawCandidates.map((c) => probeNitroCandidate(c.url, c.id, c.label, c.quality))
    );
    return settled.filter((s): s is ResolvedSource => Boolean(s));
  } catch {
    return [];
  }
}

async function resolvePrimarySources(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<{ sources: ResolvedSource[]; thumbnailsUrl?: string; error?: string }> {
  const endpointUrl = isTv
    ? `${STREAM_PRIMARY_API}?tmdb=${encodeURIComponent(tmdbId)}&s=${season}&e=${episode}`
    : `${STREAM_PRIMARY_API}?tmdb=${encodeURIComponent(tmdbId)}&type=movie`;

  try {
    const primaryRes = await fetchWithTimeout(
      endpointUrl,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: "https://player.moonflix.website/",
          Accept: "application/json",
        },
      },
      5000
    );

    if (!primaryRes.ok) {
      return { sources: [], error: `Primary API HTTP ${primaryRes.status}` };
    }

    const data: any = await primaryRes.json();
    const rawSources: Array<{ url: string; quality?: string }> = [];
    const pushCandidate = (candidateUrl: unknown, quality?: unknown) => {
      if (typeof candidateUrl !== "string") return;
      const trimmed = candidateUrl.trim();
      if (!isSafeExternalHttpUrl(trimmed)) return;
      if (!rawSources.some((item) => item.url === trimmed)) {
        rawSources.push({
          url: trimmed,
          quality: typeof quality === "string" && quality.trim() ? quality.trim() : "Auto",
        });
      }
    };

    if (Array.isArray(data?.sources)) {
      for (const s of data.sources) {
        pushCandidate(s?.url || s?.file || s?.src, s?.quality || s?.label);
      }
    }
    pushCandidate(data?.m3u8, "Auto");
    pushCandidate(data?.streamUrl, "Auto");
    pushCandidate(data?.url, "Auto");
    pushCandidate(data?.file, "Auto");

    if (rawSources.length === 0 && data?.m3u8_path && data?._base) {
      try {
        const built = new URL(data.m3u8_path, `${data._base}/`).href;
        pushCandidate(built, "Auto");
      } catch {}
    }

    if (data?.available === false || rawSources.length === 0) {
      return { sources: [], error: data?.error || "Primary stream unavailable" };
    }

    const candidates = rawSources.slice(0, 2);
    const probeResults = await Promise.all(
      candidates.map((s) => probePlayableUrl(s.url, PRIMARY_REFERER))
    );
    const playableSources = candidates.filter((_, idx) => probeResults[idx]);

    if (playableSources.length === 0) {
      return { sources: [], error: "Primary stream link expired or unreadable" };
    }

    const proxiedSources: ResolvedSource[] = playableSources.map((s, idx) => ({
      id: `fast-hd-${idx}`,
      label: idx === 0 ? `Fast HD${s.quality && s.quality !== "Auto" ? ` (${s.quality})` : ""}` : s.quality || `Fast HD ${idx + 1}`,
      quality: s.quality || "Auto",
      streamType: detectStreamType(s.url),
      isHevc: isHevcMp4Url(s.url),
      url: toProxyUrl(s.url, PRIMARY_REFERER),
    }));

    const thumbnailsUrl =
      data?.thumbnails && typeof data.thumbnails === "string" && isSafeExternalHttpUrl(data.thumbnails)
        ? toProxyUrl(data.thumbnails, PRIMARY_REFERER)
        : undefined;

    return { sources: proxiedSources, thumbnailsUrl };
  } catch (err: any) {
    return { sources: [], error: err?.message || "Primary API timeout" };
  }
}

async function resolveBackupSources(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<{ sources: ResolvedSource[]; thumbnailsUrl?: string }> {
  const endpointUrl = isTv
    ? `${STREAM_BACKUP_API}?type=tv&tmdb=${encodeURIComponent(tmdbId)}&s=${season}&e=${episode}`
    : `${STREAM_BACKUP_API}?type=movie&tmdb=${encodeURIComponent(tmdbId)}`;

  try {
    const backupRes = await fetchWithTimeout(
      endpointUrl,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: "https://player.moonflix.website/",
          Accept: "application/json",
        },
      },
      5000
    );

    if (!backupRes.ok) return { sources: [] };
    const data: any = await backupRes.json();
    const backupUrls: Array<{ url: string; quality?: string }> = [];
    const pushBackupCandidate = (candidateUrl: unknown, quality?: unknown) => {
      if (typeof candidateUrl !== "string") return;
      const trimmed = candidateUrl.trim();
      if (!isSafeExternalHttpUrl(trimmed)) return;
      if (!backupUrls.some((b) => b.url === trimmed)) {
        backupUrls.push({
          url: trimmed,
          quality: typeof quality === "string" && quality.trim() ? quality.trim() : "HD",
        });
      }
    };

    pushBackupCandidate(data?.m3u8, "HD");
    pushBackupCandidate(data?.streamUrl, "HD");
    pushBackupCandidate(data?.url, "HD");
    pushBackupCandidate(data?.file, "HD");
    if (Array.isArray(data?.sources)) {
      for (const s of data.sources) {
        pushBackupCandidate(s?.url || s?.file || s?.src, s?.quality || s?.label);
      }
    }

    if (data?.available === false || backupUrls.length === 0) return { sources: [] };

    const candidates = backupUrls.slice(0, 2);
    const probeResults = await Promise.all(
      candidates.map((s) => probePlayableUrl(s.url, BACKUP_REFERER))
    );
    const playableBackups = candidates.filter((_, idx) => probeResults[idx]);
    if (playableBackups.length === 0) return { sources: [] };

    const thumbnailsUrl =
      data?.thumbnails && typeof data.thumbnails === "string" && isSafeExternalHttpUrl(data.thumbnails)
        ? toProxyUrl(data.thumbnails, BACKUP_REFERER)
        : undefined;

    return {
      sources: playableBackups.map((s, idx) => ({
        id: `backup-hd-${idx}`,
        label: idx === 0 ? "Backup HD" : `Backup ${idx + 1}`,
        quality: s.quality || "HD",
        streamType: detectStreamType(s.url),
        isHevc: isHevcMp4Url(s.url),
        url: toProxyUrl(s.url, BACKUP_REFERER),
      })),
      thumbnailsUrl,
    };
  } catch {
    return { sources: [] };
  }
}

function unsealPlay4uValue(raw: unknown, sealKey: string): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("pa!~")) return trimmed;
  try {
    let b64 = trimmed.slice(4).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    let out = "";
    for (let i = 0; i < bin.length; i++) {
      out += String.fromCharCode(bin.charCodeAt(i) ^ sealKey.charCodeAt(i % sealKey.length));
    }
    return out.trim();
  } catch {
    return "";
  }
}

function extractBalancedJsonAfter(text: string, markerRegex: RegExp): any | null {
  const m = text.match(markerRegex);
  if (!m || m.index === undefined) return null;
  const start = m.index + m[0].length;
  const braceStart = text.indexOf("{", start);
  if (braceStart === -1) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = braceStart; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(braceStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function resolvePlay4uSources(
  imdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<{ sources: ResolvedSource[]; thumbnailsUrl?: string }> {
  if (!imdbId || !/^tt\d+$/i.test(imdbId)) return { sources: [] };
  const sPad = String(season).padStart(2, "0");
  const ePad = String(episode).padStart(2, "0");
  const pageUrl = isTv
    ? `https://play4u.org/series/${encodeURIComponent(imdbId)}/s-${sPad}/ep-${ePad}`
    : `https://play4u.org/${encodeURIComponent(imdbId)}`;

  try {
    let res = await fetchWithTimeout(
      pageUrl,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: "https://mooflix.online/",
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      },
      4800
    );
    if (!res.ok) {
      res = await fetchWithTimeout(
        pageUrl,
        {
          headers: {
            "User-Agent": DEFAULT_UA,
            Referer: "https://play4u.org/",
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        },
        4500
      );
    }
    if (!res.ok) return { sources: [] };
    const html = await res.text();
    const sealKey =
      html.match(/window\.__PA_SEAL_KEY__\s*=\s*["']([^"']+)["']/)?.[1] || "pa4u-stream-seal-v1";
    const playData = extractBalancedJsonAfter(html, /window\.__PA_PLAY__\s*=\s*/);
    if (!playData || !playData.ok) return { sources: [] };

    const rawStreams: any[] = Array.isArray(playData.streams) ? [...playData.streams] : [];
    const item = playData.item || {};
    if (rawStreams.length === 0 && item.video_url) {
      rawStreams.push({
        id: item.stream_id || 1,
        m3u8_url: item.video_url,
        thumbs_vtt_url: item.thumbs_url || item.thumbs_vtt_url,
        languages: item.languages,
        qualities: item.qualities,
      });
    }
    if (rawStreams.length === 0) return { sources: [] };

    let resolvedVtt: string | undefined;
    const candidates = rawStreams.slice(0, 4);
    const settled = await Promise.all(
      candidates.map(async (st, idx) => {
        const rawM3u8 = unsealPlay4uValue(st?.m3u8_url || st?.hls || st?.stream_url || st?.url || "", sealKey);
        if (!rawM3u8 || !isSafeExternalHttpUrl(rawM3u8)) return null;
        const [refProbe, noRefProbe] = await Promise.all([
          probeStreamWithReferer(rawM3u8, PLAY4U_REFERER, "hls"),
          probeStreamWithReferer(rawM3u8, NO_REFERER, "hls"),
        ]);
        const probe = refProbe.ok ? refProbe : noRefProbe;
        if (!probe.ok) return null;

        if (!resolvedVtt) {
          const vttRaw = unsealPlay4uValue(st?.thumbs_vtt_url || st?.thumbs_url || item.thumbs_url || "", sealKey);
          if (vttRaw && isSafeExternalHttpUrl(vttRaw)) {
            resolvedVtt = toProxyUrl(vttRaw, probe.referer, { vtt: true });
          }
        }

        const langs: string[] = Array.isArray(st?.languages)
          ? st.languages.map((l: any) => String(l?.name || l?.code || "").trim()).filter(Boolean)
          : [];
        const langText = langs.length > 1 ? "Multi-Audio" : langs[0] || "";
        const label = langText ? `Dual Audio VIP • ${langText}` : "Dual Audio VIP • Adaptive";

        return {
          id: `play4u-${idx}`,
          label,
          quality: "1080p",
          streamType: "hls" as const,
          url: toProxyUrl(rawM3u8, probe.referer),
        } as ResolvedSource;
      })
    );

    return {
      sources: settled.filter((s): s is ResolvedSource => Boolean(s)),
      thumbnailsUrl: resolvedVtt,
    };
  } catch {
    return { sources: [] };
  }
}

const CUSTOM_STREAM_CACHE_TTL_MS = 90 * 1000;
const customStreamResolveCache = new Map<string, { payload: any; timestamp: number }>();
const tmdbToImdbCache = new Map<string, { imdbId: string; timestamp: number }>();

async function lookupImdbIdForTmdb(
  tmdbId: string,
  isTv: boolean,
  tmdbApiKey: string
): Promise<string> {
  if (!tmdbId || !/^\d+$/.test(tmdbId) || !tmdbApiKey) return "";
  const key = `${isTv ? "tv" : "movie"}:${tmdbId}`;
  const cached = tmdbToImdbCache.get(key);
  if (cached && Date.now() - cached.timestamp < 6 * 60 * 60 * 1000) {
    return cached.imdbId;
  }
  try {
    const extRes = await fetchWithTimeout(
      `https://api.themoviedb.org/3/${isTv ? "tv" : "movie"}/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbApiKey}`,
      {},
      2500
    );
    if (extRes.ok) {
      const extData: any = await extRes.json();
      const resolved = typeof extData?.imdb_id === "string" && extData.imdb_id.startsWith("tt")
        ? extData.imdb_id.trim()
        : "";
      if (resolved) {
        if (tmdbToImdbCache.size > 500) {
          const first = tmdbToImdbCache.keys().next().value;
          if (first) tmdbToImdbCache.delete(first);
        }
        tmdbToImdbCache.set(key, { imdbId: resolved, timestamp: Date.now() });
        return resolved;
      }
    }
  } catch {}
  return "";
}

export async function handleCustomPlayerStreamResolve(
  url: URL,
  tmdbApiKey = ""
): Promise<Response> {
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows" || rawType === "anime";
  let tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("tmdb") || "").trim();
  let imdbId = (url.searchParams.get("imdbId") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);
  const bypassCache = url.searchParams.has("r") || url.searchParams.get("force") === "1";

  if (tmdbId.startsWith("tt") && !imdbId) {
    imdbId = tmdbId;
    tmdbId = "";
  }

  if (!tmdbId && imdbId.startsWith("tt") && tmdbApiKey) {
    try {
      const findRes = await fetchWithTimeout(
        `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?api_key=${tmdbApiKey}&external_source=imdb_id`,
        {},
        3000
      );
      if (findRes.ok) {
        const findData: any = await findRes.json();
        const hit = isTv
          ? findData.tv_results?.[0] || findData.movie_results?.[0]
          : findData.movie_results?.[0] || findData.tv_results?.[0];
        if (hit?.id) tmdbId = String(hit.id);
      }
    } catch {}
  }

  if (!tmdbId) {
    return jsonRes({ available: false, error: "Missing TMDB ID" }, 400);
  }

  const cacheKey = `v2:${isTv ? "tv" : "movie"}:${tmdbId}:${season}:${episode}`;
  if (!bypassCache) {
    const cached = customStreamResolveCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CUSTOM_STREAM_CACHE_TTL_MS) {
      return jsonRes(cached.payload, 200, "no-cache, no-store, must-revalidate");
    }
  }

  if (!imdbId && tmdbApiKey) {
    imdbId = await lookupImdbIdForTmdb(tmdbId, isTv, tmdbApiKey);
  }

  // Kick off all providers in parallel; do not block fast HLS streams on slow cold-starting Render dynos
  const nxshaPromise = resolveNxshaSources(tmdbId, isTv, season, episode, imdbId);
  const nitroPromise = resolveNitroSources(tmdbId, isTv, season, episode);
  const play4uPromise = imdbId
    ? resolvePlay4uSources(imdbId, isTv, season, episode)
    : Promise.resolve({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined });
  const primaryPromise = resolvePrimarySources(tmdbId, isTv, season, episode);
  const backupPromise = resolveBackupSources(tmdbId, isTv, season, episode);

  const [nxshaSources, nitroSources] = await Promise.all([nxshaPromise, nitroPromise]);
  let play4uHit: { sources: ResolvedSource[]; thumbnailsUrl?: string } = { sources: [] };
  if (nitroSources.length > 0 || nxshaSources.length > 0) {
    const racedP4 = await Promise.race([
      play4uPromise,
      new Promise<{ sources: ResolvedSource[]; thumbnailsUrl?: string }>((resolve) =>
        setTimeout(() => resolve({ sources: [] }), 5000)
      ),
    ]);
    play4uHit = racedP4;
  } else {
    play4uHit = await play4uPromise;
  }

  const hasFastHls =
    nxshaSources.some((s) => s.streamType === "hls") ||
    nitroSources.some((s) => s.streamType === "hls") ||
    play4uHit.sources.some((s) => s.streamType === "hls");
  const hasFastSources = nxshaSources.length + nitroSources.length + play4uHit.sources.length > 0;

  let primaryHit: { sources: ResolvedSource[]; thumbnailsUrl?: string; error?: string } = { sources: [] };
  let backupHit: { sources: ResolvedSource[]; thumbnailsUrl?: string } = { sources: [] };

  const slowResolvers = Promise.all([primaryPromise, backupPromise]);
  if (hasFastSources) {
    const waitMs = hasFastHls ? 450 : 1200;
    const raced = await Promise.race([
      slowResolvers,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs)),
    ]);
    if (raced) {
      [primaryHit, backupHit] = raced;
    }
  } else {
    [primaryHit, backupHit] = await slowResolvers;
  }

  const nxshaHls = nxshaSources.filter((s) => s.streamType === "hls");
  const nxshaMp4 = nxshaSources.filter((s) => s.streamType === "mp4" && !s.isHevc);
  const nxshaHevc = nxshaSources.filter((s) => s.streamType === "mp4" && s.isHevc);

  const nitroHls = nitroSources.filter((s) => s.streamType === "hls" && !s.isHevc);
  const nitroMp4 = nitroSources.filter((s) => s.streamType === "mp4" && !s.isHevc);
  const nitroHevc = nitroSources.filter((s) => s.isHevc);

  const standardPrimary = primaryHit.sources.filter((s) => !s.isHevc);
  const hevcPrimary = primaryHit.sources.filter((s) => s.isHevc);
  const standardBackup = backupHit.sources.filter((s) => !s.isHevc);
  const hevcBackup = backupHit.sources.filter((s) => s.isHevc);

  const nitroSourcesFirst = [
    ...nitroHls,
    ...nxshaHls,
    ...play4uHit.sources,
    ...standardPrimary.filter((s) => s.streamType === "hls"),
    ...standardBackup.filter((s) => s.streamType === "hls"),
  ];
  const hlsPool = nitroSourcesFirst;
  hlsPool.sort((a, b) => sourceLanguagePriority(b) - sourceLanguagePriority(a));

  const mp4Pool = [...nitroMp4, ...nxshaMp4, ...standardPrimary.filter((s) => s.streamType === "mp4"), ...standardBackup.filter((s) => s.streamType === "mp4")];
  mp4Pool.sort((a, b) => sourceLanguagePriority(b) - sourceLanguagePriority(a));

  const hevcPool = [...hevcPrimary, ...hevcBackup, ...nxshaHevc, ...nitroHevc];
  hevcPool.sort((a, b) => sourceLanguagePriority(b) - sourceLanguagePriority(a));

  const combinedSources: ResolvedSource[] = [...hlsPool, ...mp4Pool, ...hevcPool];

  const seenUrls = new Set<string>();
  const cleanedSources = combinedSources
    .filter((item) => {
      if (seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      return true;
    })
    .map(({ isHevc: _omit, ...rest }) => rest);

  if (cleanedSources.length > 0) {
    const payload = {
      available: true,
      provider: nitroHls.length > 0 ? "nitro" : nxshaHls.length > 0 ? "fast-mirror" : play4uHit.sources.length > 0 ? "dual-audio" : standardPrimary.length > 0 ? "primary" : "backup",
      resolvedTmdbId: tmdbId,
      streamUrl: cleanedSources[0].url,
      sources: cleanedSources,
      thumbnailsUrl: primaryHit.thumbnailsUrl || backupHit.thumbnailsUrl || play4uHit.thumbnailsUrl,
    };
    if (customStreamResolveCache.size > 300) {
      const oldestKey = customStreamResolveCache.keys().next().value;
      if (oldestKey) customStreamResolveCache.delete(oldestKey);
    }
    customStreamResolveCache.set(cacheKey, { payload, timestamp: Date.now() });
    return jsonRes(payload, 200, "no-cache, no-store, must-revalidate");
  }

  return jsonRes(
    {
      available: false,
      resolvedTmdbId: tmdbId,
      error: primaryHit.error || "No playable stream found for this title",
    },
    200,
    "no-cache"
  );
}

const DIRECT_SEG_ALLOW_TTL_MS = 6 * 60 * 60 * 1000;
const DIRECT_SEG_DENY_TTL_MS = 5 * 60 * 1000;
const directCorsSegmentHostCache = new Map<string, { allowed: boolean; checkedAt: number }>();

async function canFetchSegmentDirectly(sampleSegmentUrl: string): Promise<boolean> {
  if (!isSafeExternalHttpUrl(sampleSegmentUrl)) return false;
  let host = "";
  try {
    host = new URL(sampleSegmentUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cached = directCorsSegmentHostCache.get(host);
  if (cached) {
    const ttl = cached.allowed ? DIRECT_SEG_ALLOW_TTL_MS : DIRECT_SEG_DENY_TTL_MS;
    if (Date.now() - cached.checkedAt < ttl) {
      return cached.allowed;
    }
  }

  let allowed = false;
  let definitive = false;
  try {
    const res = await fetchWithTimeout(
      sampleSegmentUrl,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "*/*",
          Range: "bytes=0-15",
        },
        redirect: "follow",
      },
      4500
    );
    const finalUrl = res.url || sampleSegmentUrl;
    const acao = (res.headers.get("access-control-allow-origin") || "").trim();
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    res.body?.cancel().catch(() => {});
    definitive = true;
    allowed =
      (res.ok || res.status === 206) &&
      isSafeExternalHttpUrl(finalUrl) &&
      acao === "*" &&
      !ct.includes("text/html");
  } catch {
    allowed = false;
    definitive = false;
  }

  if (definitive) {
    if (directCorsSegmentHostCache.size >= 200) {
      const oldestKey = directCorsSegmentHostCache.keys().next().value;
      if (oldestKey) directCorsSegmentHostCache.delete(oldestKey);
    }
    directCorsSegmentHostCache.set(host, { allowed, checkedAt: Date.now() });
  }
  return allowed;
}

async function fetchWithValidatedRedirects(
  initialUrl: string,
  reqHeaders: Record<string, string>,
  timeoutMs = 15000
): Promise<{ res: Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 5; hop++) {
    if (!isSafeExternalHttpUrl(currentUrl)) {
      throw new Error("Blocked unsafe target URL");
    }
    const res = await fetchWithTimeout(
      currentUrl,
      {
        headers: reqHeaders,
        redirect: "manual",
      },
      timeoutMs
    );
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      res.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error("Empty redirect location");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isSafeExternalHttpUrl(nextUrl)) {
        throw new Error("Blocked unsafe redirect target");
      }
      currentUrl = nextUrl;
      continue;
    }
    return { res, finalUrl: res.url || currentUrl };
  }
  throw new Error("Too many redirects");
}

async function fetchUpstreamWithRetry(
  targetRaw: string,
  reqHeaders: Record<string, string>,
  timeoutMs = 15000
): Promise<{ res: Response; finalUrl: string }> {
  const retryStatuses = new Set([429, 500, 502, 503, 504]);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await fetchWithValidatedRedirects(targetRaw, reqHeaders, timeoutMs);
      if (attempt === 0 && retryStatuses.has(result.res.status)) {
        result.res.body?.cancel().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      return result;
    } catch (err) {
      if (attempt === 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw new Error("Upstream fetch exhausted");
}

export async function handleCustomPlayerProxy(req: Request, url: URL): Promise<Response> {
  const targetRaw = (url.searchParams.get("url") || "").trim();
  const referer = getSafeReferer(url.searchParams.get("ref"));
  const forceVtt = url.searchParams.get("vtt") === "1";

  if (!targetRaw || !isSafeExternalHttpUrl(targetRaw)) {
    return new Response("Invalid stream URL", { status: 400, headers: CORS_HEADERS });
  }

  try {
    const targetUrl = new URL(targetRaw);
    const reqHeaders: Record<string, string> = {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
    };
    if (referer !== NO_REFERER) {
      reqHeaders.Referer = referer;
      reqHeaders.Origin = new URL(referer).origin;
    }
    const rangeHeader = req.headers.get("range");
    if (rangeHeader) {
      reqHeaders.Range = rangeHeader;
    }

    const { res: upstreamRes, finalUrl: resolvedFinalUrl } = await fetchUpstreamWithRetry(
      targetRaw,
      reqHeaders,
      15000
    );

    if (!isSafeExternalHttpUrl(resolvedFinalUrl)) {
      upstreamRes.body?.cancel().catch(() => {});
      return new Response("Blocked unsafe redirect", { status: 403, headers: CORS_HEADERS });
    }

    const contentType = (upstreamRes.headers.get("content-type") || "application/octet-stream").toLowerCase();
    const pathnameLower = targetUrl.pathname.toLowerCase();

    if (forceVtt || pathnameLower.endsWith(".srt")) {
      const text = await upstreamRes.text();
      if (!upstreamRes.ok) {
        return new Response("Subtitle unavailable", { status: upstreamRes.status, headers: CORS_HEADERS });
      }
      const vtt = srtToVtt(text);
      return new Response(vtt, {
        status: 200,
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          ...CORS_HEADERS,
        },
      });
    }

    const rewritePlaylistResponse = async (playlistText: string, basePlaylistUrl: string, status: number) => {
      const apiKeyParam = getApiKeyParam(basePlaylistUrl) || getApiKeyParam(targetRaw);
      const lines = playlistText.split(/\r?\n/);
      const isMasterPlaylist =
        playlistText.includes("#EXT-X-STREAM-INF") || playlistText.includes("#EXT-X-MEDIA:");
      const isMediaPlaylist = !isMasterPlaylist && playlistText.includes("#EXTINF");

      let allowDirectSegments = false;
      if (isMediaPlaylist) {
        const firstSegLine = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
        if (firstSegLine) {
          try {
            const firstSegAbs = appendApiKey(new URL(firstSegLine, basePlaylistUrl).toString(), apiKeyParam);
            allowDirectSegments = await canFetchSegmentDirectly(firstSegAbs);
          } catch {}
        }
      }

      const rewritten = lines
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
              try {
                const abs = appendApiKey(new URL(uri, basePlaylistUrl).toString(), apiKeyParam);
                if (!isSafeExternalHttpUrl(abs)) return `URI="${uri}"`;
                return `URI="${toProxyUrl(abs, referer)}"`;
              } catch {
                return `URI="${uri}"`;
              }
            });
          }
          try {
            const abs = appendApiKey(new URL(trimmed, basePlaylistUrl).toString(), apiKeyParam);
            if (!isSafeExternalHttpUrl(abs)) return line;
            if (allowDirectSegments) {
              return abs;
            }
            return toProxyUrl(abs, referer);
          } catch {
            return line;
          }
        })
        .join("\n");

      return new Response(rewritten, {
        status,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          ...CORS_HEADERS,
        },
      });
    };

    const looksLikeHlsExt =
      contentType.includes("mpegurl") ||
      pathnameLower.endsWith(".m3u8") ||
      pathnameLower.endsWith(".m3u");

    const maybeDisguisedPlaylist =
      looksLikeHlsExt ||
      (upstreamRes.ok &&
        !contentType.startsWith("video/") &&
        !contentType.startsWith("audio/") &&
        !pathnameLower.endsWith(".ts") &&
        !pathnameLower.endsWith(".mp4") &&
        !pathnameLower.endsWith(".vtt") &&
        !pathnameLower.endsWith(".png") &&
        !pathnameLower.endsWith(".webp"));

    if (looksLikeHlsExt && upstreamRes.ok) {
      const playlistText = await upstreamRes.text();
      return rewritePlaylistResponse(playlistText, resolvedFinalUrl, upstreamRes.status);
    }

    if (maybeDisguisedPlaylist && upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      const firstRead = await reader.read();
      const firstChunk = firstRead.value;
      if (firstChunk && firstChunk.length > 0) {
        const sampleText = new TextDecoder().decode(firstChunk.subarray(0, 64)).trimStart();
        if (sampleText.startsWith("#EXTM3U")) {
          const chunks: Uint8Array[] = [firstChunk];
          let done = firstRead.done;
          while (!done) {
            const next = await reader.read();
            if (next.value) chunks.push(next.value);
            done = next.done;
          }
          const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
          const merged = new Uint8Array(totalLen);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          const fullText = new TextDecoder().decode(merged);
          return rewritePlaylistResponse(fullText, resolvedFinalUrl, upstreamRes.status);
        }

        // Not an M3U8 playlist — stream first chunk + remaining upstream body with zero full-file buffering
        const passStream = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(firstChunk);
            if (firstRead.done) {
              controller.close();
              return;
            }
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) controller.enqueue(value);
              }
              controller.close();
            } catch (e) {
              controller.error(e);
            }
          },
          cancel() {
            reader.cancel().catch(() => {});
          },
        });

        const isTsMagic = firstChunk.length >= 189 && firstChunk[0] === 0x47 && firstChunk[188] === 0x47;
        const normalizedCt = isTsMagic
          ? "video/mp2t"
          : upstreamRes.headers.get("content-type") || "application/octet-stream";

        const passHeaders: Record<string, string> = {
          "Content-Type": normalizedCt,
          "Cache-Control": /\.(ts|m4s|m4a|mp4|vtt|key|png|jpg|html|js)(\?|$)/i.test(pathnameLower)
            ? "public, max-age=3600"
            : "no-cache",
          ...CORS_HEADERS,
        };
        const contentLength = upstreamRes.headers.get("content-length");
        if (contentLength) passHeaders["Content-Length"] = contentLength;
        const contentRange = upstreamRes.headers.get("content-range");
        if (contentRange) passHeaders["Content-Range"] = contentRange;
        const acceptRanges = upstreamRes.headers.get("accept-ranges");
        if (acceptRanges) passHeaders["Accept-Ranges"] = acceptRanges;

        return new Response(passStream, {
          status: upstreamRes.status,
          headers: passHeaders,
        });
      }
    }

    const resHeaders: Record<string, string> = {
      "Content-Type":
        pathnameLower.endsWith(".png") && (contentType.includes("text/html") || contentType.includes("octet-stream"))
          ? "image/png"
          : upstreamRes.headers.get("content-type") || "application/octet-stream",
      "Cache-Control": /\.(ts|m4s|m4a|mp4|vtt|key|png|webp)(\?|$)/i.test(pathnameLower)
        ? "public, max-age=3600"
        : "no-cache",
      ...CORS_HEADERS,
    };

    const contentLength = upstreamRes.headers.get("content-length");
    if (contentLength) resHeaders["Content-Length"] = contentLength;
    const contentRange = upstreamRes.headers.get("content-range");
    if (contentRange) resHeaders["Content-Range"] = contentRange;
    const acceptRanges = upstreamRes.headers.get("accept-ranges");
    if (acceptRanges) resHeaders["Accept-Ranges"] = acceptRanges;

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch {
    return new Response("Stream proxy timeout", { status: 504, headers: CORS_HEADERS });
  }
}

interface SubtitleTrackOut {
  id: string;
  srclang: string;
  label: string;
  url: string;
}

async function fetchNxshaSubtitles(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<SubtitleTrackOut[]> {
  const fetchWithKey = async (key: string): Promise<{ tracks: SubtitleTrackOut[]; decryptFailed: boolean }> => {
    const q = encodeURIComponent(
      encryptNxshaPayload(
        {
          tmdbId,
          type: isTv ? "tv" : "movie",
          season,
          episode,
        },
        key
      )
    );
    const embedReferer = isTv
      ? `${NXSHA_BASE_URL}/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
      : `${NXSHA_BASE_URL}/embed/movie/${encodeURIComponent(tmdbId)}`;

    const res = await fetchWithTimeout(
      `${NXSHA_BASE_URL}/api/subtitles?q=${q}`,
      {
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: embedReferer,
          Accept: "application/json",
        },
      },
      4000
    );
    if (!res.ok) return { tracks: [], decryptFailed: false };
    const json: any = await res.json();
    if (!json?._hash) return { tracks: [], decryptFailed: false };
    const decrypted = decryptNxshaHash(json._hash, key);
    if (!decrypted) return { tracks: [], decryptFailed: true };
    const list: any[] = Array.isArray(decrypted?.subtitles) ? decrypted.subtitles : [];
    return {
      tracks: list
        .filter((item) => item && typeof item.uri === "string" && isSafeExternalHttpUrl(item.uri))
        .slice(0, 24)
        .map((item, idx) => {
          const lang = String(item.language || "en").toLowerCase();
          const label = String(item.title || LANG_LABELS[lang] || lang.toUpperCase()).trim();
          return {
            id: `nx-sub-${lang}-${idx}`,
            srclang: lang.slice(0, 2),
            label,
            url: toProxyUrl(String(item.uri).trim(), NO_REFERER, { vtt: true }),
          };
        }),
      decryptFailed: false,
    };
  };

  try {
    let key = await getNxshaPayloadKey();
    if (!key) return [];
    let out = await fetchWithKey(key);
    if (out.decryptFailed) {
      const refreshed = await getNxshaPayloadKey(true);
      if (refreshed && refreshed !== key) {
        key = refreshed;
        out = await fetchWithKey(key);
      }
    }
    return out.tracks;
  } catch {
    return [];
  }
}

async function fetchVdrkSubtitles(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<SubtitleTrackOut[]> {
  try {
    const endpoint = isTv
      ? `https://sub.vdrk.site/v1/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
      : `https://sub.vdrk.site/v1/movie/${encodeURIComponent(tmdbId)}`;
    const res = await fetchWithTimeout(
      endpoint,
      { headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" } },
      3200
    );
    if (!res.ok) return [];
    const list: any = await res.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.file === "string" && isSafeExternalHttpUrl(item.file.trim()))
      .slice(0, 30)
      .map((item, idx) => {
        const rawLabel = String(item.label || "Subtitle").trim();
        const lower = rawLabel.toLowerCase();
        const srclang =
          lower.startsWith("hindi") ? "hi" :
          lower.startsWith("eng") ? "en" :
          lower.startsWith("arab") ? "ar" :
          lower.startsWith("span") ? "es" :
          lower.startsWith("fren") ? "fr" :
          lower.slice(0, 2) || "en";
        return {
          id: `vdrk-sub-${srclang}-${idx}`,
          srclang,
          label: rawLabel,
          url: toProxyUrl(item.file.trim(), NO_REFERER, { vtt: true }),
        };
      });
  } catch {
    return [];
  }
}

async function fetchVidySubtitles(
  imdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<SubtitleTrackOut[]> {
  if (!imdbId || !/^tt\d+$/i.test(imdbId)) return [];
  try {
    const endpoint = isTv
      ? `https://subtitles.vidy.st/search?id=${encodeURIComponent(imdbId)}&season=${season}&episode=${episode}`
      : `https://subtitles.vidy.st/search?id=${encodeURIComponent(imdbId)}`;
    const res = await fetchWithTimeout(
      endpoint,
      { headers: { "User-Agent": DEFAULT_UA, Referer: NITRO_REFERER, Accept: "application/json" } },
      3200
    );
    if (!res.ok) return [];
    const list: any = await res.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.url === "string" && isSafeExternalHttpUrl(item.url.trim()))
      .slice(0, 24)
      .map((item, idx) => {
        const lang = String(item.language || "en").toLowerCase().slice(0, 2);
        const label = String(item.display || LANG_LABELS[lang] || lang.toUpperCase()).trim();
        return {
          id: `vidy-sub-${lang}-${idx}`,
          srclang: lang,
          label,
          url: toProxyUrl(item.url.trim(), NO_REFERER, { vtt: true }),
        };
      });
  } catch {
    return [];
  }
}

async function fetchVidoutCdnSubtitles(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<SubtitleTrackOut[]> {
  try {
    let streamUrl = "";
    if (isTv) {
      const seasonRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/tv/${encodeURIComponent(tmdbId)}/S${season}.json`,
        { headers: { "User-Agent": DEFAULT_UA } },
        2500
      );
      if (!seasonRes.ok) return [];
      const map: any = await seasonRes.json();
      if (typeof map?.[String(episode)] === "string") streamUrl = map[String(episode)].trim();
    } else {
      const movieRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        2500
      );
      if (!movieRes.ok) return [];
      streamUrl = (await movieRes.text()).trim();
    }
    if (!streamUrl || !isSafeExternalHttpUrl(streamUrl)) return [];

    const candidates: Array<{ code: string; label: string; url: string }> = [];
    const parsed = new URL(streamUrl);
    if (parsed.pathname.includes("/hls3/")) {
      const match = parsed.pathname.match(/\/([a-z0-9-]+)\/hls3\/([a-z0-9_-]+)\/([a-z0-9_-]+)\/([a-z0-9_.-]+)_(?:,|[nhl]\/)/i);
      if (match) {
        const [, srv, prefix, folderId, filePrefix] = match;
        const langs = [
          { code: "hin", srclang: "hi", label: "Hindi" },
          { code: "eng", srclang: "en", label: "English" },
          { code: "tam", srclang: "ta", label: "Tamil" },
          { code: "tel", srclang: "te", label: "Telugu" },
          { code: "spa", srclang: "es", label: "Spanish" },
          { code: "ara", srclang: "ar", label: "Arabic" },
        ];
        for (const l of langs) {
          candidates.push({
            code: l.srclang,
            label: l.label,
            url: `https://${srv.toLowerCase()}.acek-cdn.com/vtt/${prefix}/${folderId}/${filePrefix}_${l.code}.vtt`,
          });
        }
      }
    } else if (parsed.pathname.includes("/play/")) {
      const match = parsed.pathname.match(/^\/([a-z0-9_-]+)\/play\/([a-z0-9_-]+)\//i);
      if (match) {
        const [, folder, id] = match;
        for (const code of ["hi", "en", "ta", "te", "es", "ar"]) {
          candidates.push({
            code,
            label: LANG_LABELS[code] || code.toUpperCase(),
            url: `https://vsembed.com/img/${folder}/${id}/sub/${code}.vtt`,
          });
        }
      }
    }

    if (candidates.length === 0) return [];
    const found = await Promise.all(
      candidates.map(async (c, idx) => {
        if (!isSafeExternalHttpUrl(c.url)) return null;
        try {
          const r = await fetchWithTimeout(c.url, { headers: { "User-Agent": DEFAULT_UA, Referer: NITRO_REFERER } }, 2000);
          if (!r.ok) {
            r.body?.cancel().catch(() => {});
            return null;
          }
          const sample = (await r.text()).slice(0, 32);
          if (!sample.includes("WEBVTT")) return null;
          return {
            id: `vcdn-sub-${c.code}-${idx}`,
            srclang: c.code,
            label: c.label,
            url: toProxyUrl(c.url, NITRO_REFERER, { vtt: true }),
          } as SubtitleTrackOut;
        } catch {
          return null;
        }
      })
    );
    return found.filter((x): x is SubtitleTrackOut => Boolean(x));
  } catch {
    return [];
  }
}

export async function handleCustomPlayerSubtitles(url: URL, tmdbApiKey = ""): Promise<Response> {
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  const tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("tmdb") || "").trim();
  let imdbId = (url.searchParams.get("imdbId") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  if (!tmdbId || !/^\d+$/.test(tmdbId)) {
    return jsonRes({ tracks: [] }, 200, "public, max-age=300");
  }

  if (!imdbId && tmdbApiKey) {
    try {
      const extUrl = isTv
        ? `https://api.themoviedb.org/3/tv/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbApiKey}`
        : `https://api.themoviedb.org/3/movie/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbApiKey}`;
      const extRes = await fetchWithTimeout(extUrl, {}, 2500);
      if (extRes.ok) {
        const extData: any = await extRes.json();
        if (typeof extData?.imdb_id === "string" && extData.imdb_id.startsWith("tt")) {
          imdbId = extData.imdb_id.trim();
        }
      }
    } catch {}
  }

  const fetchGithubSubs = async (): Promise<SubtitleTrackOut[]> => {
    try {
      const jsonUrl = isTv
        ? `${GITHUB_SUB_RAW}/sub/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}/subtitles.json`
        : `${GITHUB_SUB_RAW}/sub/movie/${encodeURIComponent(tmdbId)}/subtitles.json`;

      const res = await fetchWithTimeout(jsonUrl, { headers: { "User-Agent": DEFAULT_UA } }, 3200);
      if (!res.ok) return [];

      const data: any = await res.json();
      const subs = data?.subtitles || {};
      return Object.entries(subs)
        .filter(([, subUrl]) => typeof subUrl === "string" && isSafeExternalHttpUrl(subUrl))
        .map(([lang, subUrl]) => {
          const code = lang.toLowerCase();
          return {
            id: `ext-${code}`,
            srclang: code.slice(0, 2),
            label: LANG_LABELS[code] || lang.toUpperCase(),
            url: toProxyUrl(subUrl as string, "https://player.moonflix.website/", { vtt: true }),
          };
        });
    } catch {
      return [];
    }
  };

  const [githubTracks, nxshaTracks, vidoutCdnTracks, vidyTracks, vdrkTracks] = await Promise.all([
    fetchGithubSubs(),
    fetchNxshaSubtitles(tmdbId, isTv, season, episode),
    fetchVidoutCdnSubtitles(tmdbId, isTv, season, episode),
    fetchVidySubtitles(imdbId, isTv, season, episode),
    fetchVdrkSubtitles(tmdbId, isTv, season, episode),
  ]);

  const merged: SubtitleTrackOut[] = [];
  const seenLabels = new Set<string>();
  for (const track of [...githubTracks, ...nxshaTracks, ...vidoutCdnTracks, ...vidyTracks, ...vdrkTracks]) {
    const norm = track.label.toLowerCase();
    if (seenLabels.has(norm)) continue;
    seenLabels.add(norm);
    merged.push(track);
  }

  return jsonRes({ tracks: merged }, 200, "public, max-age=1800");
}
