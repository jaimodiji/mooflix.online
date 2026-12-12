import CryptoJS from "crypto-js";

const STREAM_PRIMARY_API = "https://vidb-02at.onrender.com/api/stream";
const STREAM_BACKUP_API = "https://vidzy-0aej.onrender.com/api/stream";
const NXSHA_BASE_URL = "https://nxsha.space";
const WEB_NXSHA_BASE_URL = "https://web.nxsha.app";
const PRIMARY_REFERER = "https://embed.filmu.in/";
const BACKUP_REFERER = "https://player.vidzee.wtf/";
const NITRO_REFERER = "https://vidout.pages.dev/";
const NXSHA_REFERER = "https://nxsha.space/";
const WEB_NXSHA_REFERER = "https://web.nxsha.app/";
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
  WEB_NXSHA_REFERER,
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

class SubrequestBudget {
  private used = 0;
  readonly limit: number;
  readonly isEdge: boolean;
  readonly probeMemo = new Map<string, Promise<ProbeOutcome>>();
  readonly fallbackCandidates: ResolvedSource[] = [];

  constructor(isEdge: boolean, limit?: number) {
    this.isEdge = isEdge;
    this.limit = limit ?? (isEdge ? 36 : 250);
  }

  remaining(): number {
    return Math.max(0, this.limit - this.used);
  }

  tryAcquire(count = 1): boolean {
    if (this.used + count > this.limit) return false;
    this.used += count;
    return true;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000,
  budget?: SubrequestBudget
): Promise<Response> {
  if (budget && !budget.tryAcquire(1)) {
    throw new Error("Subrequest budget exhausted");
  }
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
  const cleaned = srt
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!cleaned) return "";
  if (/^(<!doctype|<html|<head|<body|<script)/i.test(cleaned)) {
    return "";
  }
  const strippedAss = cleaned.replace(/\{\\[^}]*\}/g, "");
  if (strippedAss.startsWith("WEBVTT")) {
    return `${strippedAss}\n`;
  }
  const normalized = strippedAss
    .replace(/(^|\n)(\d):(\d{2}:\d{2})[,.](\d{3})/g, "$10$2:$3.$4")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
    .replace(/(\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  if (!/\d{2}:\d{2}(?::\d{2})?\.\d{3}\s*-->/.test(normalized)) {
    return "";
  }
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
  hintType?: string,
  budget?: SubrequestBudget
): Promise<ProbeOutcome> {
  if (!isSafeExternalHttpUrl(streamUrl)) {
    return { ok: false, referer, allowDirectCors: false };
  }
  const memoKey = `${referer}|${streamUrl}`;
  if (budget) {
    const existing = budget.probeMemo.get(memoKey);
    if (existing) return existing;
  }
  const runProbe = async (): Promise<ProbeOutcome> => {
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
      2800,
      budget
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
      ct.includes("application/json") ||
      (streamKind === "hls" && (ct.startsWith("image/") || ct.includes("javascript") || ct.includes("octet-stream")));

    if (mayBeDisguisedText) {
      if (streamKind === "mp4") {
        res.body?.cancel().catch(() => {});
        return { ok: false, status: res.status, referer, allowDirectCors: false };
      }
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
  };
  const promise = runProbe();
  if (budget) {
    budget.probeMemo.set(memoKey, promise);
  }
  return promise;
}

async function probePlayableUrl(
  streamUrl: string,
  referer: string,
  budget?: SubrequestBudget
): Promise<boolean> {
  const outcome = await probeStreamWithReferer(streamUrl, referer, undefined, budget);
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

// Dynamic public cipher key cache for nxsha.space & web.nxsha.app embed APIs
const NXSHA_KEY_TTL_MS = 6 * 60 * 60 * 1000;
const SEED_NXSHA_KEY = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";
let cachedNxshaKey: { value: string; fetchedAt: number } | null = {
  value: SEED_NXSHA_KEY,
  fetchedAt: Date.now(),
};
let nxshaKeyPromise: Promise<string | null> | null = null;

function readEnvKey(): string {
  try {
    const g = (globalThis as any)?.process?.env?.NXSHA_EMBED_KEY;
    return typeof g === "string" ? g.trim() : "";
  } catch {
    return "";
  }
}

export async function getNxshaPayloadKey(
  forceRefresh = false,
  budget?: SubrequestBudget
): Promise<string | null> {
  const envKey = readEnvKey();
  if (envKey) return envKey;

  if (!forceRefresh && cachedNxshaKey && Date.now() - cachedNxshaKey.fetchedAt < NXSHA_KEY_TTL_MS) {
    return cachedNxshaKey.value;
  }
  if (forceRefresh) {
    cachedNxshaKey = null;
  }

  const isEdge =
    Boolean(budget?.isEdge) || typeof (globalThis as any).WebSocketPair !== "undefined";
  if (!isEdge && nxshaKeyPromise) return nxshaKeyPromise;

  const fetchTask = (async () => {
    try {
      const htmlRes = await fetchWithTimeout(
        `${NXSHA_BASE_URL}/embed/movie/550`,
        { headers: { "User-Agent": DEFAULT_UA, Accept: "text/html" } },
        4000,
        budget
      );
      if (!htmlRes.ok) return null;
      const html = await htmlRes.text();
      // Prioritize page chunks at the tail and skip runtime/turbopack/polyfill chunks
      const rawChunks = Array.from(
        new Set(html.match(/\/_next\/static\/chunks\/[^"'\s<>]+\.js/g) || [])
      );
      const maxInitial = budget?.isEdge ? 8 : 14;
      const filteredChunks = rawChunks
        .filter((c) => !/(turbopack|webpack|polyfills|framework|main-app)/i.test(c))
        .reverse()
        .slice(0, maxInitial);

      const extractKeyFromJs = (jsText: string): string | null => {
        const idx = jsText.indexOf("AES.decrypt(");
        if (idx === -1) return null;
        const snippet = jsText.slice(Math.max(0, idx - 240), idx + 80);
        const match = snippet.match(/["']([a-f0-9]{32,128})["']/i);
        return match ? match[1] : null;
      };

      const nestedSet = new Set<string>();
      const batchSize = budget?.isEdge ? 4 : 5;
      for (let i = 0; i < filteredChunks.length; i += batchSize) {
        if (budget && budget.remaining() <= 2) break;
        const batch = filteredChunks.slice(i, i + batchSize);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800, budget)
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

      const maxNested = budget?.isEdge ? 4 : 10;
      const nestedChunks = Array.from(nestedSet).reverse().slice(0, maxNested);
      for (let i = 0; i < nestedChunks.length; i += batchSize) {
        if (budget && budget.remaining() <= 2) break;
        const batch = nestedChunks.slice(i, i + batchSize);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800, budget)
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
  })();

  if (isEdge) {
    return fetchTask;
  }
  nxshaKeyPromise = fetchTask.finally(() => {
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
    return /\b(hindi|hin|multi|dual)\b/i.test(label) ? 8 : 7;
  }
  if (id.startsWith("nx-castle")) {
    return /\b(hindi|hin)\b/i.test(label) ? 6 : 4;
  }
  if (id.startsWith("nx-watchout")) return 5;
  if (id.startsWith("nx-purstream")) return 4;
  if (id.startsWith("nx-k4khdhub")) return -2;
  if (/\b(hindi|hin)\b|हिन्दी|हिंदी/i.test(label)) return 4;
  if (/\b(multi|dual)\b/i.test(label) || id.startsWith("nitro-")) {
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
  if (provider === "awsind") {
    return clean ? `Multi-Lang HLS • ${clean}` : "Multi-Lang HLS";
  }
  if (provider === "zoko") {
    return clean ? `Anime HLS • ${clean}` : "Anime HLS • HD";
  }
  if (provider === "mhbox") {
    return clean ? `Hindi Multi • ${clean}` : "Hindi Multi • HD";
  }
  if (provider === "bdxs") {
    return clean ? `Multi Blue • ${clean}` : "Multi Blue • HD";
  }
  if (provider === "stvv") {
    return clean ? `Fast Stream • ${clean}` : "Fast Stream • HD";
  }
  if (provider === "imovr") {
    return clean ? `Top HD • ${clean}` : "Top HD";
  }
  if (provider === "yomovies") {
    return clean ? `Hindi Cinema • ${clean}` : "Hindi Cinema • HD";
  }
  if (provider === "vidapi") {
    return clean ? `Cloud API • ${clean}` : "Cloud API • HD";
  }
  if (provider === "levi") {
    return clean ? `Ultra Stream • ${clean}` : "Ultra Stream • HD";
  }
  if (provider === "toonstream") {
    return clean ? `Toon Hindi • ${clean}` : "Toon Hindi • HD";
  }
  if (provider === "tamilblasters") {
    return clean ? `Regional HD • ${clean}` : "Regional HD";
  }
  if (provider === "filmyfly") {
    return clean ? `Bollywood FHD • ${clean}` : "Bollywood FHD";
  }
  if (provider === "moviesdrive") {
    return clean ? `Drive 4K • ${clean}` : "Drive 4K • HD";
  }
  if (provider === "movone") {
    return clean ? `MovOne HD • ${clean}` : "MovOne HD";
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
  imdbId: string,
  budget?: SubrequestBudget
): Promise<ResolvedSource[]> {
  let activeKey = await getNxshaPayloadKey(false, budget);
  if (!activeKey) return [];

  const allProviders: Array<{ scraper: string; preferRef: string; fallbackRef: string; maxPick: number }> = [
    { scraper: "nitro", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 2 : 3 },
    { scraper: "purstream", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "castle", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 2 : 4 },
    { scraper: "watchout", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "mahalala", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 3 },
    { scraper: "streamflix", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "hdhub4u", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 3 },
    { scraper: "vixolity", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "ophim", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "k4khdhub", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
  ];
  const providers = budget?.isEdge ? allProviders.slice(0, 7) : allProviders;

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
      4200,
      budget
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
        const pushFallback = (refToUse: string) => {
          if (!budget || budget.fallbackCandidates.length >= 6) return;
          if (budget.fallbackCandidates.some((f) => f.url.includes(encodeURIComponent(rawUrl)) || f.url === rawUrl)) return;
          const label = formatNxshaLabel(cfg.scraper, item.label, item.quality);
          budget.fallbackCandidates.push({
            id: `nx-fb-${cfg.scraper}-${idx}`,
            label,
            quality: String(item.quality || item.label || "HD")
              .replace(/\s*-\s*\[NX\]/gi, "")
              .replace(/\b(nxsha|play4u)\b/gi, "")
              .trim() || "HD",
            streamType: kind,
            isHevc: isHevcMp4Url(rawUrl),
            url: toProxyUrl(rawUrl, refToUse),
          });
        };
        if (budget && budget.remaining() < 1) {
          pushFallback(cfg.preferRef);
          return null;
        }
        let probe = await probeStreamWithReferer(rawUrl, cfg.preferRef, item.type, budget);
        if (!probe.ok && cfg.fallbackRef !== cfg.preferRef && (!budget?.isEdge || budget.remaining() > 2)) {
          probe = await probeStreamWithReferer(rawUrl, cfg.fallbackRef, item.type, budget);
        }
        if (!probe.ok) {
          // Keep real Server 3 (nxsha) links if server probe only failed due to timeout/403/budget (not 404/410)
          if (probe.status !== 404 && probe.status !== 410) {
            pushFallback(probe.referer || cfg.preferRef);
          }
          return null;
        }

        const label = formatNxshaLabel(cfg.scraper, item.label, item.quality);
        const canDirectMp4 = kind === "mp4" && probe.referer === NO_REFERER;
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
  if (needsKeyRefresh && (!budget?.isEdge || budget.remaining() > 14)) {
    const refreshedKey = await getNxshaPayloadKey(true, budget);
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

let cachedWebNxshaKey: { value: string; fetchedAt: number } | null = {
  value: SEED_NXSHA_KEY,
  fetchedAt: Date.now(),
};
let webNxshaKeyPromise: Promise<string | null> | null = null;

async function getWebNxshaPayloadKey(
  forceRefresh = false,
  budget?: SubrequestBudget
): Promise<string | null> {
  if (!forceRefresh && cachedWebNxshaKey && Date.now() - cachedWebNxshaKey.fetchedAt < NXSHA_KEY_TTL_MS) {
    return cachedWebNxshaKey.value;
  }
  if (forceRefresh) {
    cachedWebNxshaKey = null;
  }
  const isEdge =
    Boolean(budget?.isEdge) || typeof (globalThis as any).WebSocketPair !== "undefined";
  if (!isEdge && webNxshaKeyPromise) return webNxshaKeyPromise;

  const fetchTask = (async () => {
    try {
      const htmlRes = await fetchWithTimeout(
        `${WEB_NXSHA_BASE_URL}/embed/movie/550`,
        { headers: { "User-Agent": DEFAULT_UA, Accept: "text/html" } },
        4000,
        budget
      );
      if (!htmlRes.ok) return null;
      const html = await htmlRes.text();
      const rawChunks = Array.from(
        new Set(html.match(/\/_next\/static\/chunks\/[^"'\s<>]+\.js/g) || [])
      );
      const maxInitial = budget?.isEdge ? 8 : 14;
      const filteredChunks = rawChunks
        .filter((c) => !/(turbopack|webpack|polyfills|framework|main-app)/i.test(c))
        .reverse()
        .slice(0, maxInitial);

      const extractKeyFromJs = (jsText: string): string | null => {
        const idx = jsText.indexOf("AES.decrypt(");
        if (idx === -1) return null;
        const snippet = jsText.slice(Math.max(0, idx - 240), idx + 80);
        const match = snippet.match(/["']([a-f0-9]{32,128})["']/i);
        return match ? match[1] : null;
      };

      const nestedSet = new Set<string>();
      const batchSize = budget?.isEdge ? 4 : 5;
      for (let i = 0; i < filteredChunks.length; i += batchSize) {
        if (budget && budget.remaining() <= 2) break;
        const batch = filteredChunks.slice(i, i + batchSize);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${WEB_NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800, budget)
              .then((r) => (r.ok ? r.text() : ""))
              .catch(() => "")
          )
        );
        for (const body of bodies) {
          const found = extractKeyFromJs(body);
          if (found) {
            cachedWebNxshaKey = { value: found, fetchedAt: Date.now() };
            return found;
          }
          for (const m of body.match(/static\/chunks\/[a-z0-9._-]+\.js/gi) || []) {
            const path = `/_next/${m}`;
            if (!rawChunks.includes(path)) nestedSet.add(path);
          }
        }
      }

      const maxNested = budget?.isEdge ? 4 : 14;
      const nestedChunks = Array.from(nestedSet).reverse().slice(0, maxNested);
      for (let i = 0; i < nestedChunks.length; i += batchSize) {
        if (budget && budget.remaining() <= 2) break;
        const batch = nestedChunks.slice(i, i + batchSize);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${WEB_NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3800, budget)
              .then((r) => (r.ok ? r.text() : ""))
              .catch(() => "")
          )
        );
        for (const body of bodies) {
          const found = extractKeyFromJs(body);
          if (found) {
            cachedWebNxshaKey = { value: found, fetchedAt: Date.now() };
            return found;
          }
        }
      }
    } catch {}
    return null;
  })();

  if (isEdge) {
    return fetchTask;
  }
  webNxshaKeyPromise = fetchTask.finally(() => {
    webNxshaKeyPromise = null;
  });
  return webNxshaKeyPromise;
}

async function resolveWebNxshaExtraSources(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number,
  imdbId: string,
  budget?: SubrequestBudget
): Promise<ResolvedSource[]> {
  let activeKey = await getWebNxshaPayloadKey(false, budget);
  if (!activeKey) return [];

  const allExtraProviders: Array<{ scraper: string; preferRef: string; fallbackRef: string; maxPick: number }> = [
    { scraper: "zoko", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "movone", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "mhbox", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "bdxs", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "yomovies", preferRef: NO_REFERER, fallbackRef: WEB_NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "filmyfly", preferRef: NO_REFERER, fallbackRef: WEB_NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "moviesdrive", preferRef: NO_REFERER, fallbackRef: WEB_NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "toonstream", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "vidapi", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "stvv", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "imovr", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "levi", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "tamilblasters", preferRef: NO_REFERER, fallbackRef: WEB_NXSHA_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
    { scraper: "awsind", preferRef: WEB_NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: budget?.isEdge ? 1 : 2 },
  ];

  // On Cloudflare Free Plan (50 subrequest cap), query top high-yield direct scrapers while preserving probe budget
  const extraProviders = budget?.isEdge ? allExtraProviders.slice(0, 5) : allExtraProviders;

  const embedReferer = isTv
    ? `${WEB_NXSHA_BASE_URL}/embed/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`
    : `${WEB_NXSHA_BASE_URL}/embed/movie/${encodeURIComponent(tmdbId)}`;

  const queryWebProvider = async (
    cfg: { scraper: string; preferRef: string; fallbackRef: string; maxPick: number },
    key: string
  ): Promise<{ sources: ResolvedSource[]; decryptFailed: boolean }> => {
    if (budget?.isEdge && budget.remaining() <= 4) {
      return { sources: [], decryptFailed: false };
    }
    const q = encryptNxshaPayload(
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
    );
    const res = await fetchWithTimeout(
      `${WEB_NXSHA_BASE_URL}/api/sources`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": DEFAULT_UA,
          Referer: embedReferer,
          Accept: "application/json",
        },
        body: JSON.stringify({ q }),
      },
      4200,
      budget
    );
    if (!res.ok) return { sources: [], decryptFailed: false };
    const json: any = await res.json();
    if (!json?._hash) return { sources: [], decryptFailed: false };
    const decrypted = decryptNxshaHash(json._hash, key);
    if (!decrypted) return { sources: [], decryptFailed: true };
    if (decrypted?.tmdbId && /^\d+$/.test(String(decrypted.tmdbId)) && String(decrypted.tmdbId) !== String(tmdbId)) {
      return { sources: [], decryptFailed: false };
    }
    if (decrypted?.type) {
      const returnedIsTv = String(decrypted.type).toLowerCase() === "tv";
      if (returnedIsTv !== isTv) return { sources: [], decryptFailed: false };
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
        if (budget && budget.remaining() < 1) return null;
        const rawUrl = item.url.trim();
        const kind = detectStreamType(rawUrl, item.type);
        let probe = await probeStreamWithReferer(rawUrl, cfg.preferRef, item.type, budget);
        if (!probe.ok && cfg.fallbackRef !== cfg.preferRef && (!budget?.isEdge || budget.remaining() > 2)) {
          probe = await probeStreamWithReferer(rawUrl, cfg.fallbackRef, item.type, budget);
        }
        if (!probe.ok) return null;

        const label = formatNxshaLabel(cfg.scraper, item.label, item.quality);
        const canDirectMp4 = kind === "mp4" && probe.referer === NO_REFERER;
        const canDirectHls = kind === "hls" && probe.allowDirectCors && probe.referer === NO_REFERER;
        const finalUrl =
          canDirectMp4 || canDirectHls ? rawUrl : toProxyUrl(rawUrl, probe.referer);

        return {
          id: `wnx-${cfg.scraper}-${idx}`,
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

  let settled = await Promise.allSettled(extraProviders.map((cfg) => queryWebProvider(cfg, activeKey!)));
  const needsKeyRefresh = settled.some(
    (item) => item.status === "fulfilled" && item.value.decryptFailed
  );
  if (needsKeyRefresh && (!budget?.isEdge || budget.remaining() > 14)) {
    const refreshedKey = await getWebNxshaPayloadKey(true, budget);
    if (refreshedKey && refreshedKey !== activeKey) {
      activeKey = refreshedKey;
      settled = await Promise.allSettled(extraProviders.map((cfg) => queryWebProvider(cfg, activeKey!)));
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
  quality: string,
  budget?: SubrequestBudget
): Promise<ResolvedSource | null> {
  const cleanUrl = candidateUrl.trim();
  if (!cleanUrl || cleanUrl.includes("#") || !isSafeExternalHttpUrl(cleanUrl)) {
    return null;
  }

  const makeSource = (url: string, kind: "hls" | "mp4", outcome: ProbeOutcome): ResolvedSource => {
    const canDirectMp4 = kind === "mp4" && outcome.referer === NO_REFERER;
    const finalUrl = canDirectMp4 ? url : toProxyUrl(url, outcome.referer);
    return {
      id,
      label,
      quality,
      streamType: kind,
      isHevc: isHevcMp4Url(url),
      url: finalUrl,
    };
  };

  if (budget?.isEdge) {
    const kind = detectStreamType(cleanUrl);
    let outcome = await probeStreamWithReferer(cleanUrl, NITRO_REFERER, kind, budget);
    if (!outcome.ok && budget.remaining() > 2) {
      outcome = await probeStreamWithReferer(cleanUrl, NO_REFERER, kind, budget);
    }
    if (outcome.ok) return makeSource(cleanUrl, kind, outcome);

    const mirrorUrl = getMirrorVideoUrl(cleanUrl);
    if (mirrorUrl && isSafeExternalHttpUrl(mirrorUrl) && budget.remaining() > 2) {
      const mKind = detectStreamType(mirrorUrl);
      const mOutcome = await probeStreamWithReferer(mirrorUrl, NO_REFERER, mKind, budget);
      if (mOutcome.ok) return makeSource(mirrorUrl, mKind, mOutcome);
    }
    return null;
  }

  const probeBatch = async (batch: Array<{ url: string; ref: string }>): Promise<ResolvedSource | null> => {
    const outcomes = await Promise.all(
      batch.map(async (attempt) => {
        const kind = detectStreamType(attempt.url);
        const outcome = await probeStreamWithReferer(attempt.url, attempt.ref, kind, budget);
        return { attempt, kind, outcome };
      })
    );
    const hit = outcomes.find((item) => item.outcome.ok);
    if (!hit) return null;
    return makeSource(hit.attempt.url, hit.kind, hit.outcome);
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
  episode: number,
  budget?: SubrequestBudget
): Promise<ResolvedSource[]> {
  try {
    if (isTv) {
      const seasonRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/tv/${encodeURIComponent(tmdbId)}/S${season}.json`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500,
        budget
      );
      if (!seasonRes.ok) return [];
      const seasonMap: any = await seasonRes.json();
      const candidate = seasonMap?.[String(episode)];
      if (typeof candidate !== "string") return [];
      const probed = await probeNitroCandidate(candidate, "nitro", "Nitro • Multi-Audio", "Multi-Audio", budget);
      return probed ? [probed] : [];
    }

    const [hlsText, orionText] = await Promise.all([
      fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500,
        budget
      )
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => ""),
      fetchWithTimeout(
        `${GITHUB_SUB_RAW}/orion/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500,
        budget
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
      rawCandidates.map((c) => probeNitroCandidate(c.url, c.id, c.label, c.quality, budget))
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
  episode: number,
  budget?: SubrequestBudget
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
      5000,
      budget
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

    const candidates = rawSources.slice(0, budget?.isEdge ? 1 : 2);
    const probeResults = await Promise.all(
      candidates.map((s) => probePlayableUrl(s.url, PRIMARY_REFERER, budget))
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
  episode: number,
  budget?: SubrequestBudget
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
      5000,
      budget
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

    const candidates = backupUrls.slice(0, budget?.isEdge ? 1 : 2);
    const probeResults = await Promise.all(
      candidates.map((s) => probePlayableUrl(s.url, BACKUP_REFERER, budget))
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
  episode: number,
  budget?: SubrequestBudget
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
          Referer: PLAY4U_REFERER,
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      },
      5000,
      budget
    );
    if (!res.ok && (!budget?.isEdge || budget.remaining() > 4)) {
      res = await fetchWithTimeout(
        pageUrl,
        {
          headers: {
            "User-Agent": DEFAULT_UA,
            Referer: "https://mooflix.online/",
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        },
        4500,
        budget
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
    const candidates = rawStreams.slice(0, budget?.isEdge ? 2 : 4);
    const settled = await Promise.all(
      candidates.map(async (st, idx) => {
        const rawM3u8 = unsealPlay4uValue(st?.m3u8_url || st?.hls || st?.stream_url || st?.url || "", sealKey);
        if (!rawM3u8 || !isSafeExternalHttpUrl(rawM3u8)) return null;
        const langs: string[] = Array.isArray(st?.languages)
          ? st.languages.map((l: any) => String(l?.name || l?.code || "").trim()).filter(Boolean)
          : [];
        const langText = langs.length > 1 ? "Multi-Audio" : langs[0] || "";
        const label = langText ? `Play • ${langText}` : "Play • Adaptive";
        const pushPlay4uFallback = (refToUse: string) => {
          if (!budget || budget.fallbackCandidates.length >= 6) return;
          budget.fallbackCandidates.unshift({
            id: `play4u-fb-${idx}`,
            label,
            quality: "1080p",
            streamType: "hls",
            url: toProxyUrl(rawM3u8, refToUse),
          });
        };
        if (budget && budget.remaining() < 1) {
          pushPlay4uFallback(PLAY4U_REFERER);
          return null;
        }
        let probe: ProbeOutcome;
        if (budget?.isEdge) {
          probe = await probeStreamWithReferer(rawM3u8, PLAY4U_REFERER, "hls", budget);
          if (!probe.ok && budget.remaining() > 2) {
            probe = await probeStreamWithReferer(rawM3u8, NO_REFERER, "hls", budget);
          }
        } else {
          const [refProbe, noRefProbe] = await Promise.all([
            probeStreamWithReferer(rawM3u8, PLAY4U_REFERER, "hls", budget),
            probeStreamWithReferer(rawM3u8, NO_REFERER, "hls", budget),
          ]);
          probe = refProbe.ok ? refProbe : noRefProbe;
        }
        if (!probe.ok) {
          if (probe.status !== 404 && probe.status !== 410) {
            pushPlay4uFallback(probe.referer || PLAY4U_REFERER);
          }
          return null;
        }

        if (!resolvedVtt) {
          const vttRaw = unsealPlay4uValue(st?.thumbs_vtt_url || st?.thumbs_url || item.thumbs_url || "", sealKey);
          if (vttRaw && isSafeExternalHttpUrl(vttRaw)) {
            resolvedVtt = toProxyUrl(vttRaw, probe.referer, { vtt: true });
          }
        }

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

const CUSTOM_STREAM_CACHE_TTL_MS = 5 * 60 * 1000;
const CUSTOM_STREAM_STALE_TTL_MS = 45 * 60 * 1000;
const customStreamResolveCache = new Map<string, { payload: any; timestamp: number }>();
const customStreamInFlight = new Map<string, Promise<any>>();
const tmdbToImdbCache = new Map<string, { imdbId: string; timestamp: number }>();

async function lookupImdbIdForTmdb(
  tmdbId: string,
  isTv: boolean,
  tmdbApiKey: string,
  budget?: SubrequestBudget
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
      2500,
      budget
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
  tmdbApiKey = "",
  options?: { edgeMode?: boolean }
): Promise<Response> {
  const isEdge =
    Boolean(options?.edgeMode) ||
    typeof (globalThis as any).WebSocketPair !== "undefined";
  const budget = new SubrequestBudget(isEdge, isEdge ? 36 : 250);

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
        3000,
        budget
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

  const streamCacheHeader = bypassCache
    ? "no-cache, no-store"
    : "public, max-age=120, s-maxage=300, stale-while-revalidate=600";
  const cacheKey = `v2:${isTv ? "tv" : "movie"}:${tmdbId}:${season}:${episode}`;
  const staleEntry = customStreamResolveCache.get(cacheKey);
  if (!bypassCache && staleEntry && Date.now() - staleEntry.timestamp < CUSTOM_STREAM_CACHE_TTL_MS) {
    return jsonRes(staleEntry.payload, 200, streamCacheHeader);
  }

  // Singleflight coalescing on Node.js only (Cloudflare Workers forbids sharing I/O Promises across requests)
  if (!bypassCache && !isEdge) {
    const existingFlight = customStreamInFlight.get(cacheKey);
    if (existingFlight) {
      try {
        const shared = await existingFlight;
        if (shared) return jsonRes(shared, 200, shared.available ? streamCacheHeader : "no-cache");
      } catch {}
    }
  }

  let resolveFlight: ((val: any) => void) | null = null;
  if (!bypassCache && !isEdge) {
    const flightPromise = new Promise<any>((resolve) => {
      resolveFlight = resolve;
    });
    customStreamInFlight.set(cacheKey, flightPromise);
  }
  const finishFlight = (payload: any) => {
    if (!bypassCache && !isEdge) customStreamInFlight.delete(cacheKey);
    if (resolveFlight) resolveFlight(payload);
  };

  try {

  if (!imdbId && tmdbApiKey) {
    imdbId = await lookupImdbIdForTmdb(tmdbId, isTv, tmdbApiKey, budget);
  }

  // Kick off providers in parallel; isolate each provider so a single failure never breaks stream resolution
  const nxshaPromise = resolveNxshaSources(tmdbId, isTv, season, episode, imdbId, budget).catch(() => [] as ResolvedSource[]);
  const nitroPromise = resolveNitroSources(tmdbId, isTv, season, episode, budget).catch(() => [] as ResolvedSource[]);
  const play4uPromise = imdbId
    ? resolvePlay4uSources(imdbId, isTv, season, episode, budget).catch(() => ({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined }))
    : Promise.resolve({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined });
  const webNxshaExtraPromise = isEdge
    ? Promise.resolve([] as ResolvedSource[])
    : resolveWebNxshaExtraSources(tmdbId, isTv, season, episode, imdbId, budget).catch(() => [] as ResolvedSource[]);
  const backupPromise = resolveBackupSources(tmdbId, isTv, season, episode, budget).catch(() => ({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined }));
  const primaryPromise = isEdge
    ? Promise.resolve({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined, error: undefined })
    : resolvePrimarySources(tmdbId, isTv, season, episode, budget).catch(() => ({ sources: [] as ResolvedSource[], thumbnailsUrl: undefined, error: undefined }));

  let [nxshaSources, webNxshaExtraSources, nitroSources] = await Promise.all([
    nxshaPromise,
    webNxshaExtraPromise,
    nitroPromise,
  ]);
  let play4uHit: { sources: ResolvedSource[]; thumbnailsUrl?: string } = { sources: [] };
  if (nitroSources.length > 0 || nxshaSources.length > 0 || webNxshaExtraSources.length > 0) {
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

  if (
    isEdge &&
    nxshaSources.length + nitroSources.length + play4uHit.sources.length === 0 &&
    budget.remaining() > 5
  ) {
    webNxshaExtraSources = await resolveWebNxshaExtraSources(tmdbId, isTv, season, episode, imdbId, budget);
  }

  const hasFastHls =
    nxshaSources.some((s) => s.streamType === "hls") ||
    webNxshaExtraSources.some((s) => s.streamType === "hls") ||
    nitroSources.some((s) => s.streamType === "hls") ||
    play4uHit.sources.some((s) => s.streamType === "hls");
  const hasFastSources =
    nxshaSources.length + webNxshaExtraSources.length + nitroSources.length + play4uHit.sources.length > 0;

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
    if (isEdge && backupHit.sources.length === 0 && budget.remaining() > 2) {
      primaryHit = await resolvePrimarySources(tmdbId, isTv, season, episode, budget);
    }
  }

  const allNxshaSources = [...nxshaSources, ...webNxshaExtraSources];
  const nxshaHls = allNxshaSources.filter((s) => s.streamType === "hls");
  const nxshaMp4 = allNxshaSources.filter((s) => s.streamType === "mp4" && !s.isHevc);
  const nxshaHevc = allNxshaSources.filter((s) => s.streamType === "mp4" && s.isHevc);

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
    if (customStreamResolveCache.size > 500) {
      const oldestKey = customStreamResolveCache.keys().next().value;
      if (oldestKey) customStreamResolveCache.delete(oldestKey);
    }
    customStreamResolveCache.set(cacheKey, { payload, timestamp: Date.now() });
    finishFlight(payload);
    return jsonRes(payload, 200, streamCacheHeader);
  }

  // Serve last-known-good stale stream list during transient upstream outages/spikes
  if (staleEntry && Date.now() - staleEntry.timestamp < CUSTOM_STREAM_STALE_TTL_MS) {
    finishFlight(staleEntry.payload);
    return jsonRes(staleEntry.payload, 200, "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
  }

  // Fallback to real unprobed Server 2 (play4u) & Server 3 (nxsha) links if server probes timed out/hit limits
  if (budget.fallbackCandidates.length > 0) {
    const fbSeen = new Set<string>();
    const fbCleaned = budget.fallbackCandidates
      .filter((item) => {
        if (fbSeen.has(item.url)) return false;
        fbSeen.add(item.url);
        return true;
      })
      .map(({ isHevc: _omit, ...rest }) => rest);
    if (fbCleaned.length > 0) {
      const fbPayload = {
        available: true,
        provider: fbCleaned[0].id?.startsWith("play4u") ? "dual-audio" : "fast-mirror",
        resolvedTmdbId: tmdbId,
        streamUrl: fbCleaned[0].url,
        sources: fbCleaned,
        thumbnailsUrl: primaryHit.thumbnailsUrl || backupHit.thumbnailsUrl || play4uHit.thumbnailsUrl,
      };
      finishFlight(fbPayload);
      return jsonRes(fbPayload, 200, "public, max-age=30, s-maxage=60");
    }
  }

  const missPayload = {
    available: false,
    resolvedTmdbId: tmdbId,
    error: primaryHit.error || "No playable stream found for this title",
  };
  finishFlight(missPayload);
  return jsonRes(missPayload, 200, "no-cache");
  } catch {
    if (staleEntry && Date.now() - staleEntry.timestamp < CUSTOM_STREAM_STALE_TTL_MS) {
      finishFlight(staleEntry.payload);
      return jsonRes(staleEntry.payload, 200, "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
    }
    if (budget.fallbackCandidates.length > 0) {
      const fbSeen = new Set<string>();
      const fbCleaned = budget.fallbackCandidates
        .filter((item) => {
          if (fbSeen.has(item.url)) return false;
          fbSeen.add(item.url);
          return true;
        })
        .map(({ isHevc: _omit, ...rest }) => rest);
      if (fbCleaned.length > 0) {
        const fbPayload = {
          available: true,
          provider: fbCleaned[0].id?.startsWith("play4u") ? "dual-audio" : "fast-mirror",
          resolvedTmdbId: tmdbId,
          streamUrl: fbCleaned[0].url,
          sources: fbCleaned,
        };
        finishFlight(fbPayload);
        return jsonRes(fbPayload, 200, "public, max-age=30, s-maxage=60");
      }
    }
    const errPayload = {
      available: false,
      resolvedTmdbId: tmdbId,
      error: "Stream temporarily busy",
    };
    finishFlight(errPayload);
    return jsonRes(errPayload, 200, "no-cache");
  }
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
  // Known Referer-protected hosts always require proxy — skip wasted probe
  if (
    host === "uprising.best" ||
    host.endsWith(".uprising.best") ||
    host === "catflix.alessiorizzo0127.workers.dev"
  ) {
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
      2500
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
  timeoutMs = 8500
): Promise<{ res: Response; finalUrl: string }> {
  const retryStatuses = new Set([429, 500, 502, 503]);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await fetchWithValidatedRedirects(targetRaw, reqHeaders, timeoutMs);
      if (attempt === 0 && retryStatuses.has(result.res.status)) {
        result.res.body?.cancel().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      return result;
    } catch (err) {
      if (attempt === 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 250));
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
      8500
    );

    if (!isSafeExternalHttpUrl(resolvedFinalUrl)) {
      upstreamRes.body?.cancel().catch(() => {});
      return new Response("Blocked unsafe redirect", { status: 403, headers: CORS_HEADERS });
    }

    const contentType = (upstreamRes.headers.get("content-type") || "application/octet-stream").toLowerCase();
    const pathnameLower = targetUrl.pathname.toLowerCase();

    if (forceVtt || pathnameLower.endsWith(".srt") || pathnameLower.endsWith(".vtt")) {
      const text = await upstreamRes.text();
      if (!upstreamRes.ok || contentType.includes("text/html")) {
        return new Response("Subtitle unavailable", {
          status: upstreamRes.ok ? 404 : upstreamRes.status,
          headers: CORS_HEADERS,
        });
      }
      const vtt = srtToVtt(text);
      if (!vtt) {
        return new Response("Subtitle invalid", { status: 404, headers: CORS_HEADERS });
      }
      return new Response(vtt, {
        status: 200,
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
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

      const isVodComplete = isMediaPlaylist && playlistText.includes("#EXT-X-ENDLIST");
      const playlistCacheControl = isVodComplete
        ? "public, max-age=120, s-maxage=300, stale-while-revalidate=600"
        : isMasterPlaylist
          ? "public, max-age=60, s-maxage=120, stale-while-revalidate=300"
          : "public, max-age=2, s-maxage=2, stale-while-revalidate=4";

      return new Response(rewritten, {
        status,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": status === 200 ? playlistCacheControl : "no-cache, no-store",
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
        !pathnameLower.endsWith(".vtt"));

    if (looksLikeHlsExt && upstreamRes.ok) {
      if (upstreamRes.status === 206 && reqHeaders.Range) {
        upstreamRes.body?.cancel().catch(() => {});
        const fullHeaders = { ...reqHeaders };
        delete fullHeaders.Range;
        const fullFetch = await fetchUpstreamWithRetry(targetRaw, fullHeaders, 8500);
        if (fullFetch.res.ok && isSafeExternalHttpUrl(fullFetch.finalUrl)) {
          const fullText = await fullFetch.res.text();
          return rewritePlaylistResponse(fullText, fullFetch.finalUrl, 200);
        }
        fullFetch.res.body?.cancel().catch(() => {});
      }
      const playlistText = await upstreamRes.text();
      return rewritePlaylistResponse(playlistText, resolvedFinalUrl, upstreamRes.status);
    }

    if (maybeDisguisedPlaylist && upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      let firstRead = await reader.read();
      let firstChunk = firstRead.value;
      // Ensure we have enough leading bytes to reliably detect #EXTM3U and 188-byte MPEG-TS sync
      if (firstChunk && firstChunk.length > 0 && firstChunk.length < 189 && !firstRead.done) {
        const extraChunks: Uint8Array[] = [firstChunk];
        let totalInit = firstChunk.length;
        while (totalInit < 189 && !firstRead.done) {
          firstRead = await reader.read();
          if (firstRead.value && firstRead.value.length > 0) {
            extraChunks.push(firstRead.value);
            totalInit += firstRead.value.length;
          }
        }
        const combinedInit = new Uint8Array(totalInit);
        let initOff = 0;
        for (const c of extraChunks) {
          combinedInit.set(c, initOff);
          initOff += c.byteLength;
        }
        firstChunk = combinedInit;
      }
      if (firstChunk && firstChunk.length > 0) {
        const sampleText = new TextDecoder().decode(firstChunk.subarray(0, 64)).trimStart();
        if (sampleText.startsWith("#EXTM3U")) {
          // Never return a truncated 206 byte-range slice for a disguised playlist
          if (upstreamRes.status === 206 && reqHeaders.Range) {
            reader.cancel().catch(() => {});
            const fullHeaders = { ...reqHeaders };
            delete fullHeaders.Range;
            const fullFetch = await fetchUpstreamWithRetry(targetRaw, fullHeaders, 8500);
            if (fullFetch.res.ok && isSafeExternalHttpUrl(fullFetch.finalUrl)) {
              const fullText = await fullFetch.res.text();
              return rewritePlaylistResponse(fullText, fullFetch.finalUrl, 200);
            }
            fullFetch.res.body?.cancel().catch(() => {});
          }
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
          return rewritePlaylistResponse(fullText, resolvedFinalUrl, upstreamRes.status === 206 ? 200 : upstreamRes.status);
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

        const isMediaChunkExt = /\.(ts|m4s|m4a|mp4|vtt|key|png|jpg|html|js|css|webp)(\?|$)/i.test(pathnameLower);
        const passHeaders: Record<string, string> = {
          "Content-Type": normalizedCt,
          "Cache-Control": upstreamRes.ok && isMediaChunkExt
            ? "public, max-age=3600, s-maxage=14400, stale-while-revalidate=86400"
            : "no-cache, no-store",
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
      "Cache-Control":
        upstreamRes.ok && /\.(ts|m4s|m4a|mp4|vtt|key|png|jpg|css|js|html|webp)(\?|$)/i.test(pathnameLower)
          ? "public, max-age=3600, s-maxage=14400, stale-while-revalidate=86400"
          : "no-cache, no-store",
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

interface SubtitleCandidateTrack {
  id: string;
  srclang: string;
  label: string;
  rawUrl: string;
  referer: string;
  fallbackUrls?: Array<{ url: string; referer: string }>;
  preVerified?: boolean;
}

const CUSTOM_SUBTITLES_TTL_MS = 30 * 60 * 1000;
const customSubtitlesCache = new Map<string, { tracks: SubtitleTrackOut[]; timestamp: number }>();
const customSubtitlesInFlight = new Map<string, Promise<SubtitleTrackOut[]>>();

async function probeSubtitleUrl(
  targetUrl: string,
  referer: string,
  budget?: SubrequestBudget
): Promise<boolean> {
  if (!isSafeExternalHttpUrl(targetUrl)) return false;
  try {
    const reqHeaders: Record<string, string> = {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
    };
    if (referer && referer !== NO_REFERER) {
      reqHeaders.Referer = referer;
      try {
        reqHeaders.Origin = new URL(referer).origin;
      } catch {}
    }
    const res = await fetchWithTimeout(targetUrl, { headers: reqHeaders }, 2800, budget);
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return false;
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html")) {
      res.body?.cancel().catch(() => {});
      return false;
    }
    let sample = "";
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let totalBytes = 0;
      while (totalBytes < 4096) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        totalBytes += value.byteLength;
        sample += decoder.decode(value, { stream: true });
        if (sample.includes("-->") || sample.includes("WEBVTT")) break;
      }
      sample += decoder.decode();
      reader.cancel().catch(() => {});
    } else {
      sample = (await res.text()).slice(0, 4096);
    }
    const cleaned = sample.replace(/^\uFEFF/, "").trimStart();
    if (!cleaned || /^(<!doctype|<html|<head|<body|<script)/i.test(cleaned)) {
      return false;
    }
    return cleaned.startsWith("WEBVTT") || cleaned.includes("-->");
  } catch {
    return false;
  }
}

async function fetchNxshaSubtitles(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number,
  budget?: SubrequestBudget
): Promise<SubtitleCandidateTrack[]> {
  const fetchWithKey = async (key: string): Promise<{ tracks: SubtitleCandidateTrack[]; decryptFailed: boolean }> => {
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
      4000,
      budget
    );
    if (!res.ok) return { tracks: [], decryptFailed: false };
    const json: any = await res.json();
    if (!json?._hash) return { tracks: [], decryptFailed: false };
    const decrypted = decryptNxshaHash(json._hash, key);
    if (!decrypted) return { tracks: [], decryptFailed: true };
    const list: any[] = Array.isArray(decrypted?.subtitles) ? decrypted.subtitles : [];
    return {
      tracks: list
        .filter(
          (item) =>
            item &&
            typeof item.uri === "string" &&
            isSafeExternalHttpUrl(item.uri) &&
            !/dl\.opensubtitles\.org/i.test(item.uri)
        )
        .slice(0, 20)
        .map((item, idx) => {
          const lang = String(item.language || "en").toLowerCase();
          const label = String(item.title || LANG_LABELS[lang] || lang.toUpperCase()).trim();
          return {
            id: `nx-sub-${lang}-${idx}`,
            srclang: lang.slice(0, 2),
            label,
            rawUrl: String(item.uri).trim(),
            referer: NO_REFERER,
          };
        }),
      decryptFailed: false,
    };
  };

  try {
    let key = await getNxshaPayloadKey(false, budget);
    if (!key) return [];
    let out = await fetchWithKey(key);
    if (out.decryptFailed) {
      const refreshed = await getNxshaPayloadKey(true, budget);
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

async function fetchVidySubtitles(
  imdbId: string,
  isTv: boolean,
  season: number,
  episode: number,
  budget?: SubrequestBudget
): Promise<SubtitleCandidateTrack[]> {
  if (!imdbId || !/^tt\d+$/i.test(imdbId)) return [];
  try {
    const endpoint = isTv
      ? `https://subtitles.vidy.st/search?id=${encodeURIComponent(imdbId)}&season=${season}&episode=${episode}`
      : `https://subtitles.vidy.st/search?id=${encodeURIComponent(imdbId)}`;
    const res = await fetchWithTimeout(
      endpoint,
      { headers: { "User-Agent": DEFAULT_UA, Referer: NITRO_REFERER, Accept: "application/json" } },
      3500,
      budget
    );
    if (!res.ok) return [];
    const list: any = await res.json();
    if (!Array.isArray(list)) return [];

    const valid = list.filter(
      (item) =>
        item &&
        typeof item.url === "string" &&
        isSafeExternalHttpUrl(item.url.trim()) &&
        !["sub", "idx"].includes(String(item.format || "").toLowerCase())
    );
    if (valid.length === 0) return [];

    const scoreItem = (item: any) => {
      const fmt = String(item?.format || "").toLowerCase();
      const fmtBonus =
        fmt === "vtt" ? 600000 : fmt === "srt" ? 500000 : fmt === "ssa" || fmt === "ass" ? 50000 : 0;
      const trusted = item?.isTrusted ? 1000000 : 0;
      const nonHi = item?.isHearingImpaired ? 0 : 100000;
      const dl = Math.min(99999, Number(item?.downloadCount || 0));
      return fmtBonus + trusted + nonHi + dl;
    };

    const byLang = new Map<string, any[]>();
    for (const item of valid) {
      const code = String(item.language || "en").toLowerCase().trim() || "en";
      const group = byLang.get(code) || [];
      group.push(item);
      byLang.set(code, group);
    }

    const priorityLangs = ["en", "hi", "es", "fr", "ar", "de", "pt", "ta", "te", "ml", "ja", "ko", "zh"];
    const sortedEntries = [...byLang.entries()].sort(([a], [b]) => {
      const ia = priorityLangs.indexOf(a.slice(0, 2));
      const ib = priorityLangs.indexOf(b.slice(0, 2));
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    const maxLangs = budget?.isEdge ? 22 : 28;
    return sortedEntries.slice(0, maxLangs).map(([code, items], idx) => {
      const sorted = [...items].sort((a, b) => scoreItem(b) - scoreItem(a));
      const primary = sorted[0];
      const srclang = code.slice(0, 2);
      const label = String(primary.display || LANG_LABELS[code] || LANG_LABELS[srclang] || code.toUpperCase()).trim();
      const seenUrls = new Set<string>([primary.url.trim()]);
      const fallbackUrls: Array<{ url: string; referer: string }> = [];
      for (const alt of sorted.slice(1)) {
        const altUrl = alt.url.trim();
        if (!seenUrls.has(altUrl)) {
          seenUrls.add(altUrl);
          fallbackUrls.push({ url: altUrl, referer: NO_REFERER });
        }
        if (fallbackUrls.length >= 2) break;
      }
      return {
        id: `vidy-sub-${srclang}-${idx}`,
        srclang,
        label,
        rawUrl: primary.url.trim(),
        referer: NO_REFERER,
        fallbackUrls,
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
  episode: number,
  budget?: SubrequestBudget
): Promise<SubtitleCandidateTrack[]> {
  try {
    let streamUrl = "";
    if (isTv) {
      const seasonRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/tv/${encodeURIComponent(tmdbId)}/S${season}.json`,
        { headers: { "User-Agent": DEFAULT_UA } },
        2500,
        budget
      );
      if (!seasonRes.ok) return [];
      const map: any = await seasonRes.json();
      if (typeof map?.[String(episode)] === "string") streamUrl = map[String(episode)].trim();
    } else {
      const movieRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        2500,
        budget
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
        const ok = await probeSubtitleUrl(c.url, NITRO_REFERER, budget);
        if (!ok) return null;
        return {
          id: `vcdn-sub-${c.code}-${idx}`,
          srclang: c.code,
          label: c.label,
          rawUrl: c.url,
          referer: NITRO_REFERER,
          preVerified: true,
        } as SubtitleCandidateTrack;
      })
    );
    return found.filter((x): x is SubtitleCandidateTrack => Boolean(x));
  } catch {
    return [];
  }
}

export async function handleCustomPlayerSubtitles(
  url: URL,
  tmdbApiKey = "",
  options?: { edgeMode?: boolean }
): Promise<Response> {
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  const tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("tmdb") || "").trim();
  let imdbId = (url.searchParams.get("imdbId") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  if (!tmdbId || !/^\d+$/.test(tmdbId)) {
    return jsonRes({ tracks: [] }, 200, "public, max-age=300");
  }

  const cacheKey = `${isTv ? "tv" : "movie"}:${tmdbId}:${season}:${episode}:${imdbId}`;
  const cached = customSubtitlesCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CUSTOM_SUBTITLES_TTL_MS) {
    return jsonRes({ tracks: cached.tracks }, 200, "public, max-age=1800, s-maxage=7200, stale-while-revalidate=86400");
  }
  const isEdgeRuntime =
    Boolean(options?.edgeMode) || typeof (globalThis as any).WebSocketPair !== "undefined";

  if (!isEdgeRuntime) {
    const existingSubFlight = customSubtitlesInFlight.get(cacheKey);
    if (existingSubFlight) {
      try {
        const tracks = await existingSubFlight;
        return jsonRes({ tracks }, 200, "public, max-age=1800, s-maxage=7200, stale-while-revalidate=86400");
      } catch {}
    }
  }
  let resolveSubFlight: ((tracks: SubtitleTrackOut[]) => void) | null = null;
  if (!isEdgeRuntime) {
    customSubtitlesInFlight.set(
      cacheKey,
      new Promise<SubtitleTrackOut[]>((resolve) => {
        resolveSubFlight = resolve;
      })
    );
  }
  const finishSubFlight = (tracks: SubtitleTrackOut[]) => {
    if (!isEdgeRuntime) customSubtitlesInFlight.delete(cacheKey);
    if (resolveSubFlight) resolveSubFlight(tracks);
  };
  try {
  const budget = new SubrequestBudget(isEdgeRuntime, isEdgeRuntime ? 42 : 140);

  if (!imdbId && tmdbApiKey) {
    try {
      const extUrl = isTv
        ? `https://api.themoviedb.org/3/tv/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbApiKey}`
        : `https://api.themoviedb.org/3/movie/${encodeURIComponent(tmdbId)}/external_ids?api_key=${tmdbApiKey}`;
      const extRes = await fetchWithTimeout(extUrl, {}, 2500, budget);
      if (extRes.ok) {
        const extData: any = await extRes.json();
        if (typeof extData?.imdb_id === "string" && extData.imdb_id.startsWith("tt")) {
          imdbId = extData.imdb_id.trim();
        }
      }
    } catch {}
  }

  const fetchGithubSubs = async (): Promise<SubtitleCandidateTrack[]> => {
    try {
      const jsonUrl = isTv
        ? `${GITHUB_SUB_RAW}/sub/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}/subtitles.json`
        : `${GITHUB_SUB_RAW}/sub/movie/${encodeURIComponent(tmdbId)}/subtitles.json`;

      const res = await fetchWithTimeout(jsonUrl, { headers: { "User-Agent": DEFAULT_UA } }, 3200, budget);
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
            rawUrl: String(subUrl).trim(),
            referer: "https://player.moonflix.website/",
          };
        });
    } catch {
      return [];
    }
  };

  const [githubTracks, vidoutCdnTracks, vidyTracks, nxshaTracks] = await Promise.all([
    fetchGithubSubs(),
    fetchVidoutCdnSubtitles(tmdbId, isTv, season, episode, budget),
    fetchVidySubtitles(imdbId, isTv, season, episode, budget),
    fetchNxshaSubtitles(tmdbId, isTv, season, episode, budget),
  ]);

  // Group all candidate URLs by subtitle label so if primary URL fails, we automatically probe its backup URLs
  const grouped = new Map<string, SubtitleCandidateTrack>();
  for (const track of [...githubTracks, ...vidoutCdnTracks, ...vidyTracks, ...nxshaTracks]) {
    const norm = track.label.toLowerCase();
    const existing = grouped.get(norm);
    if (!existing) {
      grouped.set(norm, {
        ...track,
        fallbackUrls: [...(track.fallbackUrls || [])],
      });
    } else {
      const extras = [
        { url: track.rawUrl, referer: track.referer },
        ...(track.fallbackUrls || []),
      ];
      const existingFallbacks = existing.fallbackUrls || [];
      for (const ex of extras) {
        if (
          ex.url !== existing.rawUrl &&
          !existingFallbacks.some((f) => f.url === ex.url)
        ) {
          existingFallbacks.push(ex);
        }
      }
      existing.fallbackUrls = existingFallbacks;
      if (track.preVerified) {
        existing.rawUrl = track.rawUrl;
        existing.referer = track.referer;
        existing.preVerified = true;
      }
    }
  }

  const candidates = [...grouped.values()].slice(0, isEdgeRuntime ? 24 : 30);

  // Verify every candidate track live so ONLY actually working, cue-bearing subtitles appear in the menu
  const verifiedTracks = (
    await Promise.all(
      candidates.map(async (candidate): Promise<SubtitleTrackOut | null> => {
        if (candidate.preVerified) {
          return {
            id: candidate.id,
            srclang: candidate.srclang,
            label: candidate.label,
            url: toProxyUrl(candidate.rawUrl, candidate.referer, { vtt: true }),
          };
        }

        const attempts = [
          { url: candidate.rawUrl, referer: candidate.referer },
          ...(candidate.fallbackUrls || []).slice(0, 2),
        ];

        for (const attempt of attempts) {
          if (budget.remaining() <= 0) break;
          const ok = await probeSubtitleUrl(attempt.url, attempt.referer, budget);
          if (ok) {
            return {
              id: candidate.id,
              srclang: candidate.srclang,
              label: candidate.label,
              url: toProxyUrl(attempt.url, attempt.referer, { vtt: true }),
            };
          }
        }
        return null;
      })
    )
  ).filter((t): t is SubtitleTrackOut => Boolean(t));

  if (verifiedTracks.length > 0 || imdbId) {
    if (customSubtitlesCache.size > 500) {
      const oldestKey = customSubtitlesCache.keys().next().value;
      if (oldestKey) customSubtitlesCache.delete(oldestKey);
    }
    customSubtitlesCache.set(cacheKey, { tracks: verifiedTracks, timestamp: Date.now() });
  }

  finishSubFlight(verifiedTracks);
  return jsonRes({ tracks: verifiedTracks }, 200, "public, max-age=1800, s-maxage=7200, stale-while-revalidate=86400");
  } catch {
    finishSubFlight(cached?.tracks || []);
    return jsonRes({ tracks: cached?.tracks || [] }, 200, "public, max-age=300, s-maxage=300");
  }
}
