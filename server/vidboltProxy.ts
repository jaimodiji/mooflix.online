const VIDBOLT_HOSTS = ["https://vidbolt.xyz", "https://vidbolt.pro", "https://vidbolt.st"];

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function sanitizeUserAgent(rawUa?: string | null): string {
  if (!rawUa) return DEFAULT_UA;
  if (!/mozilla\/5\.0/i.test(rawUa)) return DEFAULT_UA;
  if (/cloudflare|node|undici|axios|curl|wget|bot|headless|spider/i.test(rawUa)) return DEFAULT_UA;
  return rawUa;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4200): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function raceFirstTruthy<T>(promises: Promise<T | null>[]): Promise<T | null> {
  if (promises.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let pending = promises.length;
    let settled = false;
    for (const p of promises) {
      p.then((val) => {
        if (!settled && val !== null) {
          settled = true;
          resolve(val);
          return;
        }
        pending -= 1;
        if (!settled && pending === 0) {
          resolve(null);
        }
      }).catch(() => {
        pending -= 1;
        if (!settled && pending === 0) {
          resolve(null);
        }
      });
    }
  });
}

function looksLikeCloudflareChallenge(html: string): boolean {
  const head = html.slice(0, 2000);
  return (
    /Attention Required!\s*\|\s*Cloudflare|Just a moment\.\.\.|cf-error-details|Enable JavaScript and cookies to continue/i.test(
      head
    ) && !html.includes("__VB__")
  );
}

async function fetchFromVidbolt(
  subpathWithQuery: string,
  userAgent?: string,
  accept = "*/*",
  refererPath = "/",
  validateHtml = false
): Promise<{ res: Response; host: string; bodyText?: string } | null> {
  const ua = sanitizeUserAgent(userAgent);

  const attempts = VIDBOLT_HOSTS.map(async (host) => {
    try {
      const targetUrl = `${host}${subpathWithQuery}`;
      const res = await fetchWithTimeout(
        targetUrl,
        {
          headers: {
            "User-Agent": ua,
            Referer: `${host}${refererPath}`,
            Accept: accept,
            "Accept-Language": "en-US,en;q=0.9",
            "Cache-Control": "no-cache",
          },
          redirect: "follow",
        },
        4200
      );
      if (!res.ok) return null;

      if (validateHtml) {
        const text = await res.text();
        if (!text || looksLikeCloudflareChallenge(text) || (!text.includes("__VB__") && !text.includes("vb-big-play"))) {
          return null;
        }
        return { res, host, bodyText: text };
      }

      return { res, host };
    } catch {
      return null;
    }
  });

  return raceFirstTruthy(attempts);
}

function parseEmbedTarget(subpath: string): { isTv: boolean; tmdbId: string; season: number; episode: number } | null {
  const tvMatch = subpath.match(/^\/embed\/tv\/([^/?#]+)\/(\d+)\/(\d+)/i);
  if (tvMatch) {
    return {
      isTv: true,
      tmdbId: decodeURIComponent(tvMatch[1]),
      season: Math.max(1, Number(tvMatch[2]) || 1),
      episode: Math.max(1, Number(tvMatch[3]) || 1),
    };
  }
  const movieMatch = subpath.match(/^\/embed\/movie\/([^/?#]+)/i);
  if (movieMatch) {
    return {
      isTv: false,
      tmdbId: decodeURIComponent(movieMatch[1]),
      season: 1,
      episode: 1,
    };
  }
  return null;
}

function buildSandboxedFallbackUrl(subpath: string): string {
  const parsed = parseEmbedTarget(subpath);
  if (!parsed || !parsed.tmdbId) return "";
  if (parsed.isTv) {
    return `https://vidfast.vc/tv/${encodeURIComponent(parsed.tmdbId)}/${parsed.season}/${parsed.episode}?autoPlay=true&theme=e50914&nextButton=false&autoNext=false`;
  }
  return `https://vidfast.vc/movie/${encodeURIComponent(parsed.tmdbId)}?autoPlay=true&theme=e50914`;
}

function renderSandboxedFallbackHtml(fallbackUrl: string): string {
  const safeUrl = JSON.stringify(fallbackUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
  iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
</style>
</head>
<body>
<iframe
  id="mf-s1-frame"
  src=${safeUrl}
  sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
  allowfullscreen
  referrerpolicy="no-referrer"
  scrolling="no"
></iframe>
<script>
  (function() {
    var frame = document.getElementById('mf-s1-frame');
    function notifyReady() {
      try { window.parent.postMessage({ type: 'ready' }, '*'); } catch (e) {}
    }
    if (frame) {
      frame.addEventListener('load', notifyReady);
    }
    setTimeout(notifyReady, 1200);
  })();
</script>
</body>
</html>`;
}

function isKnownAdScript(subpath: string): boolean {
  const lower = subpath.toLowerCase();
  if (!lower.startsWith("/player/")) return false;
  if (lower.includes("p-k4hmgbcc")) return true;
  if (/(?:ads?|pop|popunder|monetag|adsterra|acscdn|ariososhands|magsrv|onclicka|wpadmngr)/.test(lower)) {
    return true;
  }
  return false;
}

function rewriteVidboltHtml(html: string, fallbackUrl: string): string {
  // 1. Neutralize VidBolt's injected dynamic ad-script arrays (e.g. [{"src":"/player/p-k4hMGBCC.js",...}])
  html = html.replace(/\[\s*\{\s*["']src["']\s*:\s*["'][^"']+["'][^}]*\}\s*\]/g, "[]");

  // 2. Strip VidBolt analytics & any third-party ad network scripts
  html = html.replace(/<script[^>]*stats\.vidbolt\.pro[^>]*>[\s\S]*?<\/script>/gi, "");
  html = html.replace(
    /<script[^>]*src=["'](?:https?:)?\/\/[^"']*(?:vidbolt\.pro\/script|wpadmngr|magsrv|ariososhands|popads|hilltopads|onclicka|acscdn|adsterra|monetag|quge5|capitalhospitals|optimserve|auctionr|highperformanceformat|effectivecpmnetwork|doubleclick|googlesyndication)[^"']*["'][^>]*?>\s*<\/script>/gi,
    ""
  );

  // 3. Neutralize debugger anti-devtools freeze and document.domain sandbox errors
  html = html.replace(/;debugger;/g, ";");
  html = html.replace(/\bdocument\.domain\s*=\s*document\.domain/g, "void 0");

  // 4. Rewrite relative API and player asset paths to go through our clean proxy
  html = html
    .replace(/(['"`])\/api\//g, "$1/api/vidbolt/api/")
    .replace(/(['"`])\/player\//g, "$1/api/vidbolt/player/");

  const safeFallbackUrl = JSON.stringify(fallbackUrl);

  // 5. Inject early runtime Zero-Ad Shield + seamless fallback if upstream API is blocked
  const zeroAdShield = `
<meta name="referrer" content="no-referrer">
<script>
  (function() {
    var fallbackUrl = ${safeFallbackUrl};
    window.__mooflixFallback = function() {
      if (window.__mooflixDidFallback || !fallbackUrl) return;
      window.__mooflixDidFallback = true;
      try {
        document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}iframe{width:100%;height:100%;border:0;display:block;background:#000}</style></head><body><iframe src="' + fallbackUrl.replace(/"/g, '&quot;') + '" sandbox="allow-scripts allow-same-origin allow-forms allow-presentation" allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="no-referrer" scrolling="no"></iframe></body>';
        window.parent.postMessage({ type: 'ready' }, '*');
      } catch (e) {}
    };

    try {
      var origFetch = window.fetch;
      if (origFetch) {
        window.fetch = function(input) {
          var urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          var p = origFetch.apply(this, arguments);
          if (urlStr.indexOf('/api/vidbolt/api/resolve') !== -1) {
            return p.then(function(res) {
              if (!res.ok && (res.status === 502 || res.status === 403 || res.status === 503)) {
                window.__mooflixFallback();
              } else {
                try {
                  res.clone().json().then(function(d) {
                    if (d && d.upstreamBlocked) window.__mooflixFallback();
                  }).catch(function() {});
                } catch (e) {}
              }
              return res;
            }, function(err) {
              window.__mooflixFallback();
              throw err;
            });
          }
          return p;
        };
      }
    } catch (e) {}

    var stubWin = {
      close: function() {},
      closed: true,
      focus: function() {},
      blur: function() {},
      postMessage: function() {},
      location: { href: 'about:blank' }
    };
    try {
      Object.defineProperty(window, 'open', {
        configurable: true,
        writable: true,
        value: function() { return stubWin; }
      });
    } catch (e) {
      window.open = function() { return stubWin; };
    }
    window.alert = function() { return null; };
    window.confirm = function() { return true; };

    try {
      var origSubmit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function() {
        if (this && String(this.target || '').toLowerCase() === '_blank') {
          return;
        }
        return origSubmit.apply(this, arguments);
      };
    } catch (e) {}

    try {
      var origAnchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() {
        var target = String(this.getAttribute('target') || '').toLowerCase();
        var href = String(this.getAttribute('href') || '');
        if (target === '_blank' && href && !href.startsWith('/api/vidbolt/')) {
          return;
        }
        return origAnchorClick.apply(this, arguments);
      };
    } catch (e) {}

    document.addEventListener('click', function(e) {
      var el = e.target && e.target.closest ? e.target.closest('a') : null;
      if (el) {
        var target = String(el.getAttribute('target') || '').toLowerCase();
        var href = String(el.getAttribute('href') || '');
        if (target === '_blank' && href && !href.startsWith('/api/vidbolt/')) {
          e.preventDefault();
          e.stopPropagation();
          return false;
        }
      }
    }, true);

    try {
      var origAppend = Node.prototype.appendChild;
      var origInsert = Node.prototype.insertBefore;
      var origElementAppend = Element.prototype.append;
      function isBlockedScriptNode(node) {
        if (!node || node.tagName !== 'SCRIPT') return false;
        var src = String((node.getAttribute && node.getAttribute('src')) || node.src || '').toLowerCase();
        if (!src) return false;
        if (src.indexOf('p-k4hmgbcc') !== -1 || src.indexOf('stats.vidbolt') !== -1) return true;
        if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('//')) {
          if (src.indexOf(location.host.toLowerCase()) === -1 && src.indexOf('vidbolt.') === -1) {
            return true;
          }
        }
        return false;
      }
      Node.prototype.appendChild = function(node) {
        if (isBlockedScriptNode(node)) return node;
        return origAppend.apply(this, arguments);
      };
      Node.prototype.insertBefore = function(node) {
        if (isBlockedScriptNode(node)) return node;
        return origInsert.apply(this, arguments);
      };
      if (origElementAppend) {
        Element.prototype.append = function() {
          var filtered = [];
          for (var i = 0; i < arguments.length; i++) {
            if (!isBlockedScriptNode(arguments[i])) filtered.push(arguments[i]);
          }
          if (!filtered.length) return;
          return origElementAppend.apply(this, filtered);
        };
      }
    } catch (e) {}
  })();
</script>`;

  if (html.includes("<head>")) {
    html = html.replace("<head>", `<head>${zeroAdShield}`);
  } else if (html.includes("<html>")) {
    html = html.replace("<html>", `<html><head>${zeroAdShield}</head>`);
  } else {
    html = `<head>${zeroAdShield}</head>${html}`;
  }

  return html;
}

function rewriteVidboltJs(code: string): string {
  return code
    .replace(/(['"`])\/api\//g, "$1/api/vidbolt/api/")
    .replace(/(['"`])\/player\//g, "$1/api/vidbolt/player/");
}

function rewriteVidboltCss(css: string): string {
  return css
    .replace(/url\(\s*(['"]?)\/player\//g, "url($1/api/vidbolt/player/")
    .replace(/url\(\s*(['"]?)\/api\//g, "url($1/api/vidbolt/api/");
}

export async function handleVidboltProxy(req: Request, subpath: string): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  const cleanSubpath = subpath.startsWith("/") ? subpath : `/${subpath}`;
  const subpathWithQuery = `${cleanSubpath}${url.search}`;
  const userAgent = req.headers.get("user-agent");

  if (isKnownAdScript(cleanSubpath)) {
    return new Response("/* ad-blocked */", {
      status: 200,
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        ...CORS_HEADERS,
      },
    });
  }

  // API endpoints (/api/resolve, /api/episodes, /api/skip, etc.)
  if (cleanSubpath.startsWith("/api/")) {
    const result = await fetchFromVidbolt(
      subpathWithQuery,
      userAgent || undefined,
      "application/json, text/plain, */*",
      "/embed/movie/550"
    );
    if (!result) {
      return new Response(JSON.stringify({ stream: null, upstreamBlocked: true, error: "Upstream unavailable" }), {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
      });
    }
    const ct = result.res.headers.get("content-type") || "application/json; charset=utf-8";
    const body = await result.res.text();
    return new Response(body, {
      status: result.res.status,
      headers: {
        "Content-Type": ct,
        "Cache-Control": result.res.headers.get("cache-control") || "public, max-age=180",
        ...CORS_HEADERS,
      },
    });
  }

  // Player static assets (/player/*.js, *.css, *.woff2, etc.)
  if (cleanSubpath.startsWith("/player/")) {
    const result = await fetchFromVidbolt(subpathWithQuery, userAgent || undefined, "*/*", "/embed/movie/550");
    if (!result) {
      return new Response("/* Asset unavailable */", { status: 502, headers: CORS_HEADERS });
    }
    const contentType = result.res.headers.get("content-type") || "";

    if (cleanSubpath.endsWith(".js") || contentType.includes("javascript")) {
      const code = rewriteVidboltJs(await result.res.text());
      return new Response(code, {
        status: 200,
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          ...CORS_HEADERS,
        },
      });
    }

    if (cleanSubpath.endsWith(".css") || contentType.includes("text/css")) {
      const css = rewriteVidboltCss(await result.res.text());
      return new Response(css, {
        status: 200,
        headers: {
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          ...CORS_HEADERS,
        },
      });
    }

    const buf = await result.res.arrayBuffer();
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType || "application/octet-stream",
        "Cache-Control": "public, max-age=86400",
        ...CORS_HEADERS,
      },
    });
  }

  // HTML Embed pages (/embed/movie/:id, /embed/tv/:id/:s/:e, etc.)
  const fallbackUrl = buildSandboxedFallbackUrl(cleanSubpath);
  const result = await fetchFromVidbolt(
    subpathWithQuery,
    userAgent || undefined,
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "/",
    true
  );

  if (!result || !result.bodyText) {
    if (fallbackUrl) {
      return new Response(renderSandboxedFallbackHtml(fallbackUrl), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          "Referrer-Policy": "no-referrer",
          ...CORS_HEADERS,
        },
      });
    }

    return new Response(
      `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;opacity:.85;font-size:14px;">Stream unavailable on Server 1. Please select Backup 1 or Backup 2 below.</div><script>try{window.parent.postMessage({type:'MOOFLIX_PLAYER_NOT_FOUND',server:'1',reason:'vidbolt_unreachable'},'*');}catch(e){}</script></body></html>`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          ...CORS_HEADERS,
        },
      }
    );
  }

  const cleanHtml = rewriteVidboltHtml(result.bodyText, fallbackUrl);

  return new Response(cleanHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Referrer-Policy": "no-referrer-when-downgrade",
      ...CORS_HEADERS,
    },
  });
}

export async function checkVidboltAvailability(
  tmdbId: string,
  isTv: boolean,
  season: number,
  episode: number
): Promise<boolean | "unknown"> {
  if (!tmdbId) return false;
  const query = isTv
    ? `/api/resolve?type=tv&id=${encodeURIComponent(tmdbId)}&season=${season}&episode=${episode}`
    : `/api/resolve?type=movie&id=${encodeURIComponent(tmdbId)}`;

  const attempts = VIDBOLT_HOSTS.map(async (host): Promise<boolean | null> => {
    try {
      const r = await fetchWithTimeout(
        `${host}${query}`,
        {
          headers: {
            "User-Agent": DEFAULT_UA,
            Accept: "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9",
            Referer: `${host}/embed/${isTv ? `tv/${tmdbId}/${season}/${episode}` : `movie/${tmdbId}`}`,
          },
        },
        2400
      );
      if (r.status === 404) return false;
      if (!r.ok) return null;
      const json: any = await r.json();
      return Boolean(json && json.stream && Array.isArray(json.stream.sources) && json.stream.sources.length > 0);
    } catch {
      return null;
    }
  });

  const result = await raceFirstTruthy(attempts);
  return result === null ? "unknown" : result;
}
