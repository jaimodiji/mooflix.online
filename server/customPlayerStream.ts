import CryptoJS from "crypto-js";

const STREAM_PRIMARY_API = "https://vidb-02at.onrender.com/api/stream";
const STREAM_BACKUP_API = "https://vidzy-0aej.onrender.com/api/stream";
const NXSHA_BASE_URL = "https://nxsha.space";
const PRIMARY_REFERER = "https://embed.filmu.in/";
const BACKUP_REFERER = "https://player.vidzee.wtf/";
const NITRO_REFERER = "https://vidout.pages.dev/";
const NXSHA_REFERER = "https://nxsha.space/";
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
    const h = u.hostname.toLowerCase();
    if (
      !h ||
      h === "localhost" ||
      h === "0.0.0.0" ||
      h === "[::1]" ||
      h === "::1" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^fc00:/i.test(h) ||
      /^fe80:/i.test(h)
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
      3400
    );
    const finalUrl = res.url || streamUrl;
    if (!isSafeExternalHttpUrl(finalUrl)) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, referer, allowDirectCors: false };
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const acao = (res.headers.get("access-control-allow-origin") || "").trim();

    if (!res.ok || ct.includes("text/html") || ct.includes("video/x-matroska")) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, referer, allowDirectCors: false };
    }

    if (ct.includes("text/plain")) {
      const sample = (await res.text()).slice(0, 64).trimStart();
      if (!sample.startsWith("#EXTM3U")) {
        return { ok: false, status: res.status, referer, allowDirectCors: false };
      }
      return { ok: true, status: res.status, referer, allowDirectCors: acao === "*" };
    }

    res.body?.cancel().catch(() => {});
    return { ok: true, status: res.status, referer, allowDirectCors: acao === "*" };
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

async function getNxshaPayloadKey(forceRefresh = false): Promise<string | null> {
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
      // Prioritize page chunks at the tail and skip runtime/turbopack/polyfill chunks to stay lean on edge workers
      const rawChunks = Array.from(
        new Set(html.match(/\/_next\/static\/chunks\/[^"'\s<>]+\.js/g) || [])
      );
      const filteredChunks = rawChunks
        .filter((c) => !/(turbopack|webpack|polyfills|framework|main-app)/i.test(c))
        .reverse()
        .slice(0, 6);

      const extractKeyFromJs = (jsText: string): string | null => {
        const idx = jsText.indexOf("AES.decrypt(");
        if (idx === -1) return null;
        const snippet = jsText.slice(Math.max(0, idx - 240), idx + 80);
        const match = snippet.match(/["']([a-f0-9]{32,128})["']/i);
        return match ? match[1] : null;
      };

      const nestedSet = new Set<string>();
      for (let i = 0; i < filteredChunks.length; i += 3) {
        const batch = filteredChunks.slice(i, i + 3);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3500)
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

      const nestedChunks = Array.from(nestedSet).reverse().slice(0, 5);
      for (let i = 0; i < nestedChunks.length; i += 3) {
        const batch = nestedChunks.slice(i, i + 3);
        const bodies = await Promise.all(
          batch.map((chunkPath) =>
            fetchWithTimeout(`${NXSHA_BASE_URL}${chunkPath}`, { headers: { "User-Agent": DEFAULT_UA } }, 3500)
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

function scoreNxshaMp4Candidate(label: string, rawUrl: string): number {
  const lower = label.toLowerCase();
  let score = 0;
  if (!isHevcMp4Url(rawUrl)) score += 200;
  if (lower.includes("hindi") || lower.includes("hin")) score += 60;
  else if (lower.includes("original") || lower.includes("english") || lower.includes("eng")) score += 45;
  else if (lower.includes("multi")) score += 40;
  else if (/(russian|french|arabic|ptbr|turkish|spanish)/i.test(lower)) score -= 35;

  if (lower.includes("1080")) score += 25;
  else if (lower.includes("720")) score += 20;
  else if (lower.includes("2160") || lower.includes("4k")) score += 12;
  else if (lower.includes("480")) score += 8;
  else if (lower.includes("360")) score += 4;
  return score;
}

function formatNxshaLabel(provider: string, rawLabel?: string, rawQuality?: string): string {
  const clean = (rawLabel || rawQuality || "").replace(/\s*-\s*\[NX\]/gi, "").trim();
  if (provider === "purstream") {
    return clean.includes("1080") ? "Adaptive 1080p • Multi-Audio" : "Adaptive HD • Multi-Audio";
  }
  if (provider === "icemango") {
    return "Multi-Audio HLS (HD)";
  }
  if (provider === "nitro") {
    const cleaned = clean.replace(/^[^|]+\|\s*/i, "").trim();
    return cleaned ? `Fast HD • ${cleaned}` : "Fast HD • Multi-Audio";
  }
  if (provider === "castle") {
    return clean ? `Cloud HD • ${clean}` : "Cloud HD • HLS";
  }
  if (provider === "mahalala") {
    return clean ? `Direct MP4 • ${clean}` : "Direct MP4 • HD";
  }
  if (provider === "watchout") {
    return "Backup HLS • Multi";
  }
  return clean || `${provider.toUpperCase()} HD`;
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
    { scraper: "nitro", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "icemango", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 1 },
    { scraper: "purstream", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 1 },
    { scraper: "castle", preferRef: NXSHA_REFERER, fallbackRef: NO_REFERER, maxPick: 2 },
    { scraper: "mahalala", preferRef: NO_REFERER, fallbackRef: NXSHA_REFERER, maxPick: 2 },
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
      4500
    );
    if (!res.ok) return { sources: [], decryptFailed: false };
    const json: any = await res.json();
    if (!json?._hash) return { sources: [], decryptFailed: false };
    const decrypted = decryptNxshaHash(json._hash, key);
    if (!decrypted) {
      return { sources: [], decryptFailed: true };
    }
    const rawList: any[] = Array.isArray(decrypted?.sources) ? decrypted.sources : [];
    const usable = rawList.filter(
      (s) =>
        s &&
        typeof s.url === "string" &&
        !s.isEmbed &&
        String(s.type || "").toLowerCase() !== "embed" &&
        isSafeExternalHttpUrl(s.url.trim())
    );
    if (usable.length === 0) return { sources: [], decryptFailed: false };

    const ordered =
      cfg.scraper === "mahalala"
        ? [...usable]
            .sort(
              (a, b) =>
                scoreNxshaMp4Candidate(String(b.label || b.quality || ""), b.url) -
                scoreNxshaMp4Candidate(String(a.label || a.quality || ""), a.url)
            )
            .slice(0, cfg.maxPick)
        : usable.slice(0, cfg.maxPick);

    const probed = await Promise.all(
      ordered.map(async (item, idx) => {
        const rawUrl = item.url.trim();
        const kind = detectStreamType(rawUrl, item.type);
        let probe = await probeStreamWithReferer(rawUrl, cfg.preferRef, item.type);
        if (!probe.ok && (probe.status === 401 || probe.status === 403) && cfg.fallbackRef !== cfg.preferRef) {
          probe = await probeStreamWithReferer(rawUrl, cfg.fallbackRef, item.type);
        }
        if (!probe.ok) return null;

        const label = formatNxshaLabel(cfg.scraper, item.label, item.quality);
        const finalUrl =
          kind === "mp4" && probe.allowDirectCors ? rawUrl : toProxyUrl(rawUrl, probe.referer);

        return {
          id: `nx-${cfg.scraper}-${idx}`,
          label,
          quality: String(item.quality || item.label || "HD").replace(/\s*-\s*\[NX\]/gi, "").trim() || "HD",
          streamType: kind,
          isHevc: isHevcMp4Url(rawUrl),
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

async function resolveNitroSource(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<ResolvedSource | null> {
  try {
    let rawUrl = "";
    if (isTv) {
      const seasonRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/tv/${encodeURIComponent(tmdbId)}/S${season}.json`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500
      );
      if (!seasonRes.ok) return null;
      const seasonMap: any = await seasonRes.json();
      const candidate = seasonMap?.[String(episode)];
      if (typeof candidate === "string") rawUrl = candidate.trim();
    } else {
      const movieRes = await fetchWithTimeout(
        `${GITHUB_SUB_RAW}/hls/movie/${encodeURIComponent(tmdbId)}`,
        { headers: { "User-Agent": DEFAULT_UA } },
        3500
      );
      if (!movieRes.ok) return null;
      rawUrl = (await movieRes.text()).trim();
    }

    if (!rawUrl || !isSafeExternalHttpUrl(rawUrl)) return null;
    const alive = await probePlayableUrl(rawUrl, NITRO_REFERER);
    if (!alive) return null;

    return {
      id: "nitro",
      label: "Nitro • Multi-Audio",
      quality: "Multi-Audio",
      streamType: "hls",
      url: toProxyUrl(rawUrl, NITRO_REFERER),
    };
  } catch {
    return null;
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
      7500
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
      7500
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

export async function handleCustomPlayerStreamResolve(
  url: URL,
  tmdbApiKey = ""
): Promise<Response> {
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  let tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("tmdb") || "").trim();
  let imdbId = (url.searchParams.get("imdbId") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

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

  // Resolve Nxsha multi-provider streams, Nitro, Primary HD, and Backup HD in parallel
  const [nxshaSources, nitroHit, primaryHit, backupHit] = await Promise.all([
    resolveNxshaSources(tmdbId, isTv, season, episode, imdbId),
    resolveNitroSource(tmdbId, isTv, season, episode),
    resolvePrimarySources(tmdbId, isTv, season, episode),
    resolveBackupSources(tmdbId, isTv, season, episode),
  ]);

  const nxshaHls = nxshaSources.filter((s) => s.streamType === "hls");
  const nxshaMp4 = nxshaSources.filter((s) => s.streamType === "mp4" && !s.isHevc);
  const nxshaHevc = nxshaSources.filter((s) => s.streamType === "mp4" && s.isHevc);

  const standardPrimary = primaryHit.sources.filter((s) => !s.isHevc);
  const hevcPrimary = primaryHit.sources.filter((s) => s.isHevc);
  const standardBackup = backupHit.sources.filter((s) => !s.isHevc);
  const hevcBackup = backupHit.sources.filter((s) => s.isHevc);

  const combinedSources: ResolvedSource[] = [];
  if (nxshaHls.length > 0) combinedSources.push(...nxshaHls);
  if (nitroHit) combinedSources.push(nitroHit);
  if (standardPrimary.length > 0) combinedSources.push(...standardPrimary);
  if (standardBackup.length > 0) combinedSources.push(...standardBackup);
  if (nxshaMp4.length > 0) combinedSources.push(...nxshaMp4);
  if (hevcPrimary.length > 0) combinedSources.push(...hevcPrimary);
  if (hevcBackup.length > 0) combinedSources.push(...hevcBackup);
  if (nxshaHevc.length > 0) combinedSources.push(...nxshaHevc);

  const seenUrls = new Set<string>();
  const cleanedSources = combinedSources
    .filter((item) => {
      if (seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      return true;
    })
    .map(({ isHevc: _omit, ...rest }) => rest);

  if (cleanedSources.length > 0) {
    return jsonRes(
      {
        available: true,
        provider: nxshaHls.length > 0 ? "nxsha" : nitroHit ? "nitro" : standardPrimary.length > 0 ? "primary" : "backup",
        resolvedTmdbId: tmdbId,
        streamUrl: cleanedSources[0].url,
        sources: cleanedSources,
        thumbnailsUrl: primaryHit.thumbnailsUrl || backupHit.thumbnailsUrl,
      },
      200,
      "no-cache, no-store, must-revalidate"
    );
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

    const upstreamRes = await fetchWithTimeout(
      targetRaw,
      {
        headers: reqHeaders,
        redirect: "follow",
      },
      9000
    );

    const resolvedFinalUrl = upstreamRes.url || targetRaw;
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

    const looksLikeHlsExt =
      contentType.includes("mpegurl") ||
      pathnameLower.endsWith(".m3u8") ||
      pathnameLower.endsWith(".m3u");

    const maybeTextManifest =
      looksLikeHlsExt ||
      ((contentType.includes("text/plain") || pathnameLower.endsWith(".txt") || pathnameLower.includes("/m3u8")) &&
        !pathnameLower.endsWith(".srt") &&
        !pathnameLower.endsWith(".vtt") &&
        !contentType.startsWith("video/"));

    if (maybeTextManifest && upstreamRes.ok) {
      const playlistText = await upstreamRes.text();
      if (!looksLikeHlsExt && !playlistText.trimStart().startsWith("#EXTM3U")) {
        return new Response(playlistText, {
          status: upstreamRes.status,
          headers: {
            "Content-Type": upstreamRes.headers.get("content-type") || "text/plain; charset=utf-8",
            "Cache-Control": "no-cache",
            ...CORS_HEADERS,
          },
        });
      }

      const basePlaylistUrl = resolvedFinalUrl;

      const rewritten = playlistText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
              try {
                const abs = new URL(uri, basePlaylistUrl).toString();
                if (!isSafeExternalHttpUrl(abs)) return `URI="${uri}"`;
                return `URI="${toProxyUrl(abs, referer)}"`;
              } catch {
                return `URI="${uri}"`;
              }
            });
          }
          try {
            const abs = new URL(trimmed, basePlaylistUrl).toString();
            if (!isSafeExternalHttpUrl(abs)) return line;
            return toProxyUrl(abs, referer);
          } catch {
            return line;
          }
        })
        .join("\n");

      return new Response(rewritten, {
        status: upstreamRes.status,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          ...CORS_HEADERS,
        },
      });
    }

    const resHeaders: Record<string, string> = {
      "Content-Type": upstreamRes.headers.get("content-type") || "application/octet-stream",
      "Cache-Control": /\.(ts|m4s|m4a|mp4|vtt|key)(\?|$)/i.test(pathnameLower)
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
  try {
    const key = await getNxshaPayloadKey();
    if (!key) return [];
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
    if (!res.ok) return [];
    const json: any = await res.json();
    const decrypted = decryptNxshaHash(json?._hash, key);
    const list: any[] = Array.isArray(decrypted?.subtitles) ? decrypted.subtitles : [];
    return list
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
      });
  } catch {
    return [];
  }
}

export async function handleCustomPlayerSubtitles(url: URL): Promise<Response> {
  const rawType = (url.searchParams.get("type") || "movie").toLowerCase();
  const isTv = rawType === "tv" || rawType === "series" || rawType === "shows";
  const tmdbId = (url.searchParams.get("tmdbId") || url.searchParams.get("tmdb") || "").trim();
  const season = Math.max(1, Number(url.searchParams.get("s") || url.searchParams.get("season")) || 1);
  const episode = Math.max(1, Number(url.searchParams.get("e") || url.searchParams.get("episode")) || 1);

  if (!tmdbId || !/^\d+$/.test(tmdbId)) {
    return jsonRes({ tracks: [] }, 200, "public, max-age=300");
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

  const [githubTracks, nxshaTracks] = await Promise.all([
    fetchGithubSubs(),
    fetchNxshaSubtitles(tmdbId, isTv, season, episode),
  ]);

  const merged: SubtitleTrackOut[] = [];
  const seenLabels = new Set<string>();
  for (const track of [...githubTracks, ...nxshaTracks]) {
    const norm = track.label.toLowerCase();
    if (seenLabels.has(norm)) continue;
    seenLabels.add(norm);
    merged.push(track);
  }

  return jsonRes({ tracks: merged }, 200, "public, max-age=1800");
}
