import { findVerifiedSportsIptvStreams } from "./iptvDirectory.ts";

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

interface SportsHlsFeed {
  id: string;
  label: string;
  url: string;
  hd: boolean;
}

interface SportsHlsCacheEntry {
  payload: {
    success: boolean;
    streams: SportsHlsFeed[];
    fallbackEmbedUrl: string | null;
  };
  time: number;
}

const sportsHlsCache = new Map<string, SportsHlsCacheEntry>();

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

function sanitizeSportsUa(incomingUa?: string | null): string {
  if (incomingUa && incomingUa.includes("Mozilla/") && !/HeadlessChrome|PhantomJS|Puppeteer/i.test(incomingUa)) {
    return incomingUa;
  }
  return DEFAULT_UA;
}

function decodeBase64Utf8(b64: string): string {
  let clean = b64.trim().replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4) clean += "=";
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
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

async function probeDirectStream(
  rawUrl: string,
  referer: string,
  ua: string,
  dtkToken?: string
): Promise<boolean> {
  if (!isSafeExternalHttpUrl(rawUrl)) return false;
  try {
    const isMp4 = /\.(mp4|m4v|webm)(\?|$)/i.test(rawUrl);
    const headers: Record<string, string> = {
      "User-Agent": ua,
      Accept: "*/*",
    };
    if (referer) {
      headers.Referer = referer;
      try {
        headers.Origin = new URL(referer).origin;
      } catch {}
    }
    if (dtkToken) headers["X-DTK"] = dtkToken;
    if (isMp4) headers.Range = "bytes=0-1";

    const res = await fetchWithTimeout(
      rawUrl,
      { method: "GET", headers, redirect: "follow" },
      2400
    );
    if (!res.ok && res.status !== 206) {
      res.body?.cancel().catch(() => {});
      return false;
    }
    if (isMp4) {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      res.body?.cancel().catch(() => {});
      return !ct.includes("text/html");
    }
    const text = (await res.text()).slice(0, 256).trimStart();
    return text.startsWith("#EXTM3U") || text.startsWith("#EXT-X-");
  } catch {
    return false;
  }
}

function unwrapInnerStream(rawUrl: string): {
  kind: "direct" | "messi" | "html";
  url: string;
  referer: string;
  channelHint?: string;
} {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // Handle bintv-sources.pages.dev/?id=<base64url>
    if (host.includes("bintv-sources.pages.dev")) {
      const idParam = parsed.searchParams.get("id") || "";
      if (idParam) {
        try {
          const decoded = decodeBase64Utf8(idParam).trim();
          if (isSafeExternalHttpUrl(decoded)) {
            return unwrapInnerStream(decoded);
          }
        } catch {}
      }
    }

    // Handle /player/hls/?v=542&url=<encoded>&name=<channel>
    if (parsed.pathname.includes("/player/hls") || parsed.pathname.includes("/player/jw")) {
      const inner = parsed.searchParams.get("url") || "";
      const nameHint = parsed.searchParams.get("name") || "";
      if (inner && isSafeExternalHttpUrl(inner)) {
        const isMessi = /messi\.damitv\.st\/c\//i.test(inner);
        return {
          kind: isMessi ? "messi" : "direct",
          url: inner.trim(),
          referer: `${parsed.origin}/`,
          channelHint: nameHint || undefined,
        };
      }
    }

    if (/messi\.damitv\.st\/c\//i.test(trimmed)) {
      return { kind: "messi", url: trimmed, referer: "https://ondemand.st/" };
    }

    if (/\.(m3u8|mp4|m4v|webm)(\?|$)/i.test(parsed.pathname)) {
      return { kind: "direct", url: trimmed, referer: `${parsed.origin}/` };
    }

    return { kind: "html", url: trimmed, referer: `${parsed.origin}/` };
  } catch {
    return { kind: "html", url: trimmed, referer: "" };
  }
}

function extractStreamsFromHtml(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (candidate: string) => {
    const clean = candidate.replace(/\\u002F/gi, "/").replace(/\\\//g, "/").trim();
    if (!clean || !isSafeExternalHttpUrl(clean) || seen.has(clean)) return;
    if (/messi\.damitv\.st\/c\//i.test(clean)) return;
    seen.add(clean);
    found.push(clean);
  };

  // Direct .m3u8 or .mp4 URLs in HTML/script
  const directMatches = html.match(/https?:\/\/[^\s"'<>`\\]+\.(?:m3u8|mp4)(?:\?[^\s"'<>`\\]*)?/gi) || [];
  for (const m of directMatches) {
    if (!/(\.js|\.css|google|aclib|doubleclick|facebook)/i.test(m)) {
      push(m);
    }
  }

  // Common JSON / player variable patterns
  const keyRe = /(?:hlsUrl|streamUrl|videoUrl|file|source|src)\s*[:=]\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/gi;
  let km: RegExpExecArray | null;
  while ((km = keyRe.exec(html)) !== null) {
    push(km[1]);
  }

  // atob("...") base64 encoded stream URLs
  const atobRe = /atob\(\s*["']([A-Za-z0-9+/=_-]{16,400})["']\s*\)/g;
  let am: RegExpExecArray | null;
  while ((am = atobRe.exec(html)) !== null) {
    try {
      const dec = decodeBase64Utf8(am[1]).trim();
      if (/^https?:\/\/.+\.(?:m3u8|mp4)(\?|$)/i.test(dec)) {
        push(dec);
      }
    } catch {}
  }

  // Also resolve relative .m3u8 references when embedded inside clean HTML players
  const relRe = /["'](\/[a-zA-Z0-9_./-]+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(html)) !== null) {
    try {
      push(new URL(rm[1], baseUrl).toString());
    } catch {}
  }

  return found.slice(0, 4);
}

export async function handleSportsHlsRequest(
  incomingUserAgent: string | null | undefined,
  url: URL
): Promise<{ status: number; body: Record<string, unknown>; cacheControl?: string }> {
  const rawId = (url.searchParams.get("id") || "").trim();
  const titleParam = (url.searchParams.get("title") || "").trim();
  const isChannelParam = url.searchParams.get("isChannel") === "1";

  let passedEmbeds: string[] = [];
  const rawEmbedsParam = (url.searchParams.get("embeds") || "").trim();
  if (rawEmbedsParam) {
    try {
      const parsed = JSON.parse(rawEmbedsParam);
      if (Array.isArray(parsed)) {
        passedEmbeds = parsed.map((x) => String(x || "").trim()).filter(Boolean);
      }
    } catch {
      passedEmbeds = rawEmbedsParam.split("|").map((x) => x.trim()).filter(Boolean);
    }
  }
  passedEmbeds = passedEmbeds.slice(0, 6);

  let passedChannels: string[] = [];
  const rawChannelsParam = (url.searchParams.get("channels") || "").trim();
  if (rawChannelsParam) {
    try {
      const parsed = JSON.parse(rawChannelsParam);
      if (Array.isArray(parsed)) {
        passedChannels = parsed.map((x) => String(x || "").trim()).filter(Boolean);
      }
    } catch {
      passedChannels = rawChannelsParam.split("|").map((x) => x.trim()).filter(Boolean);
    }
  }

  const hasValidOndemandId =
    Boolean(rawId) &&
    /^[a-zA-Z0-9._:-]{1,120}$/.test(rawId) &&
    !rawId.startsWith("channel-") &&
    !rawId.startsWith("iptv-") &&
    !rawId.startsWith("vod-");

  if (!hasValidOndemandId && passedEmbeds.length === 0 && passedChannels.length === 0 && !titleParam) {
    return { status: 400, body: { success: false, error: "Invalid stream id", streams: [] } };
  }

  const cacheKey = `${rawId}|${passedEmbeds.join(",")}|${passedChannels.join(",")}|${isChannelParam ? titleParam : ""}`;
  const cached = sportsHlsCache.get(cacheKey);
  if (cached && Date.now() - cached.time < 35000) {
    return { status: 200, body: cached.payload, cacheControl: "public, max-age=30" };
  }

  try {
    const ua = sanitizeSportsUa(incomingUserAgent);
    const hlsFeeds: SportsHlsFeed[] = [];
    const seenTargetUrls = new Set<string>();

    const addHlsFeed = (rawUrl: unknown, label: string, referer: string, hd = true, dtk?: string) => {
      if (typeof rawUrl !== "string") return;
      const clean = rawUrl.trim();
      if (clean.startsWith("/api/stream-proxy")) {
        if (seenTargetUrls.has(clean)) return;
        seenTargetUrls.add(clean);
        hlsFeeds.push({ id: `sports-hls-${hlsFeeds.length + 1}`, label, url: clean, hd });
        return;
      }
      if (!isSafeExternalHttpUrl(clean) || seenTargetUrls.has(clean)) return;
      seenTargetUrls.add(clean);
      const params = new URLSearchParams({ url: clean, ref: referer || `${new URL(clean).origin}/` });
      if (dtk) params.set("dtk", dtk);
      hlsFeeds.push({
        id: `sports-hls-${hlsFeeds.length + 1}`,
        label,
        url: `/api/stream-proxy?${params.toString()}`,
        hd,
      });
    };

    let fallbackEmbedUrl: string | null = null;
    let validDtk = "";
    const broadcasterHints = new Set<string>(passedChannels);
    if (isChannelParam && titleParam) broadcasterHints.add(titleParam);

    // 1. Check ondemand.st & damitv.st papi/extract-url in parallel when valid ID exists
    if (hasValidOndemandId) {
      const apiResults = await Promise.all(
        ["https://ondemand.st", "https://damitv.st"].map(async (origin) => {
          try {
            const embedUrl = `${origin}/embed/?id=${encodeURIComponent(rawId)}`;
            const htmlRes = await fetchWithTimeout(
              embedUrl,
              { headers: { "User-Agent": ua, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, redirect: "follow" },
              4000
            ).catch(() => null);
            if (!htmlRes || !htmlRes.ok) return null;
            const html = await htmlRes.text();
            const dtk = html.match(/name=["']dtk["']\s+content=["']([^"']+)["']/i)?.[1]?.trim() || "";
            if (!dtk || dtk.includes("<") || dtk.length > 256) return null;

            const extractRes = await fetchWithTimeout(
              `${origin}/papi/extract-url/${encodeURIComponent(rawId)}?dtk=${encodeURIComponent(dtk)}`,
              {
                headers: {
                  "User-Agent": ua,
                  Referer: embedUrl,
                  Accept: "application/json",
                },
                redirect: "follow",
              },
              4000
            ).catch(() => null);
            if (!extractRes || !extractRes.ok) return null;
            const parsed = await extractRes.json().catch(() => null);
            return parsed ? { origin, parsed, dtk } : null;
          } catch {
            return null;
          }
        })
      );

      for (const hit of apiResults) {
        if (!hit) continue;
        const { origin, parsed, dtk } = hit;
        if (!validDtk) validDtk = dtk;

        if (parsed?.hlsUrl) addHlsFeed(parsed.hlsUrl, "Live HD (Direct HLS)", `${origin}/`, true);
        if (Array.isArray(parsed?.hdStreams)) {
          parsed.hdStreams.forEach((s: any, idx: number) =>
            addHlsFeed(typeof s === "string" ? s : s?.url || s?.hlsUrl || s?.streamUrl, `HD Feed ${idx + 1}`, `${origin}/`, true)
          );
        }
        if (Array.isArray(parsed?.sdStreams)) {
          parsed.sdStreams.forEach((s: any, idx: number) =>
            addHlsFeed(typeof s === "string" ? s : s?.url || s?.hlsUrl || s?.streamUrl, `SD Feed ${idx + 1}`, `${origin}/`, false)
          );
        }
        if (parsed?.sdUrl) addHlsFeed(parsed.sdUrl, "SD Feed", `${origin}/`, false);

        if (typeof parsed?.embedUrl === "string") {
          let rawEmbed = parsed.embedUrl.trim();
          if (rawEmbed.startsWith("enc:")) {
            try {
              rawEmbed = decodeBase64Utf8(rawEmbed.slice(4)).split("").reverse().join("");
            } catch {
              rawEmbed = "";
            }
          }
          if (isSafeExternalHttpUrl(rawEmbed)) {
            if (!fallbackEmbedUrl) fallbackEmbedUrl = rawEmbed;
            if (/\.(m3u8|mp4|m4v|webm)(\?|$)/i.test(rawEmbed) && !/messi\.damitv\.st\/c\//i.test(rawEmbed)) {
              addHlsFeed(rawEmbed, "Direct Stream", `${origin}/`, true);
            } else if (!passedEmbeds.includes(rawEmbed)) {
              passedEmbeds.push(rawEmbed);
            }
          }
        }
      }
    }

    // 2. Inspect passed embeds (decode bintv-sources / player/hls wrappers & extract playable .m3u8/.mp4)
    const unwrappedEmbeds = passedEmbeds.map((e) => unwrapInnerStream(e));
    unwrappedEmbeds.forEach((u) => {
      if (u.channelHint) broadcasterHints.add(u.channelHint);
    });

    await Promise.all(
      unwrappedEmbeds.slice(0, 6).map(async (item, idx) => {
        if (item.url.startsWith("/api/stream-proxy")) {
          addHlsFeed(item.url, item.channelHint ? `${item.channelHint} • Live HD` : `Live Feed ${idx + 1}`, item.referer, true);
          return;
        }
        if (!isSafeExternalHttpUrl(item.url)) return;

        if (item.kind === "direct") {
          const ok = await probeDirectStream(item.url, item.referer, ua);
          if (ok) {
            addHlsFeed(item.url, item.channelHint ? `${item.channelHint} • Direct HD` : `Direct Feed ${idx + 1}`, item.referer, true);
          }
          return;
        }

        if (item.kind === "messi") {
          if (validDtk) {
            const ok = await probeDirectStream(item.url, item.referer, ua, validDtk);
            if (ok) {
              addHlsFeed(item.url, item.channelHint ? `${item.channelHint} • HD` : `Live HD ${idx + 1}`, item.referer, true, validDtk);
            }
          }
          return;
        }

        // Skip HTML scraping for hosts already known to use runtime-encrypted P2P blobs
        const hostLower = (() => {
          try {
            return new URL(item.url).hostname.toLowerCase();
          } catch {
            return "";
          }
        })();
        if (
          hostLower.includes("taifood-blog.asia") ||
          hostLower.includes("ehgembxe.cfd") ||
          hostLower.includes("ondemand.st") ||
          hostLower.includes("damitv.st")
        ) {
          return;
        }

        // Try extracting direct .m3u8/.mp4 from general embed HTML pages
        try {
          const res = await fetchWithTimeout(
            item.url,
            {
              headers: {
                "User-Agent": ua,
                Referer: item.referer || "https://mooflix.online/",
                Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
              },
              redirect: "follow",
            },
            3000
          );
          if (!res.ok) return;
          const html = (await res.text()).slice(0, 350000);
          const candidates = extractStreamsFromHtml(html, res.url || item.url);
          for (const cUrl of candidates) {
            const ok = await probeDirectStream(cUrl, res.url || item.url, ua);
            if (ok) {
              addHlsFeed(cUrl, item.channelHint ? `${item.channelHint} • HD` : `Extracted HD ${idx + 1}`, res.url || item.url, true);
              break;
            }
          }
        } catch {}
      })
    );

    // 3. Broadcaster live HLS lookup from verified sports IPTV channels (when feeds are missing or for 24/7 channels)
    const hintsList = Array.from(broadcasterHints).filter(
      (h) => h && !/^server\s*\d+$/i.test(h.trim())
    );
    if (hintsList.length > 0 && hlsFeeds.length < 3) {
      const iptvFeeds = await findVerifiedSportsIptvStreams(hintsList, 3 - hlsFeeds.length);
      for (const feed of iptvFeeds) {
        addHlsFeed(feed.url, feed.label, "", feed.hd);
      }
    }

    const payload = {
      success: hlsFeeds.length > 0,
      streams: hlsFeeds,
      fallbackEmbedUrl,
    };

    if (hlsFeeds.length > 0) {
      if (sportsHlsCache.size > 250) {
        const oldest = sportsHlsCache.keys().next().value;
        if (oldest) sportsHlsCache.delete(oldest);
      }
      sportsHlsCache.set(cacheKey, { payload, time: Date.now() });
    }

    return { status: 200, body: payload, cacheControl: "public, max-age=30" };
  } catch {
    return { status: 200, body: { success: false, streams: [], fallbackEmbedUrl: null } };
  }
}
