const VIDBOLT_HOSTS = ["https://vidbolt.xyz", "https://vidbolt.pro"];

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromVidbolt(
  subpathWithQuery: string,
  userAgent?: string,
  accept = "*/*",
  refererPath = "/"
): Promise<{ res: Response; host: string } | null> {
  for (const host of VIDBOLT_HOSTS) {
    try {
      const targetUrl = `${host}${subpathWithQuery}`;
      const res = await fetchWithTimeout(
        targetUrl,
        {
          headers: {
            "User-Agent": userAgent || DEFAULT_UA,
            Referer: `${host}${refererPath}`,
            Accept: accept,
          },
          redirect: "follow",
        },
        6000
      );
      if (res.ok) {
        return { res, host };
      }
    } catch {
      // Try next mirror host
    }
  }
  return null;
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

function rewriteVidboltHtml(html: string): string {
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

  // 5. Inject early runtime Zero-Ad Shield before any script executes
  const zeroAdShield = `
<meta name="referrer" content="no-referrer">
<script>
  (function() {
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
        var src = String(node.getAttribute && node.getAttribute('src') || node.src || '').toLowerCase();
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
  const userAgent = req.headers.get("user-agent") || DEFAULT_UA;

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
      userAgent,
      "application/json, text/plain, */*",
      "/embed/movie/550"
    );
    if (!result) {
      return new Response(JSON.stringify({ stream: null, error: "Upstream unavailable" }), {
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
    const result = await fetchFromVidbolt(subpathWithQuery, userAgent, "*/*", "/embed/movie/550");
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
  const result = await fetchFromVidbolt(
    subpathWithQuery,
    userAgent,
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "/"
  );
  if (!result) {
    return new Response(
      `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;opacity:.85;font-size:14px;">Stream temporarily unavailable on Server 1. Please select Backup 1 or Backup 2 below.</div><script>try{window.parent.postMessage({type:'MOOFLIX_PLAYER_NOT_FOUND',server:'1',reason:'vidbolt_unreachable'},'*');}catch(e){}</script></body></html>`,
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

  const rawHtml = await result.res.text();
  const cleanHtml = rewriteVidboltHtml(rawHtml);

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

  for (const host of VIDBOLT_HOSTS) {
    try {
      const r = await fetchWithTimeout(
        `${host}${query}`,
        {
          headers: {
            "User-Agent": DEFAULT_UA,
            Accept: "application/json, text/plain, */*",
            Referer: `${host}/embed/${isTv ? `tv/${tmdbId}/${season}/${episode}` : `movie/${tmdbId}`}`,
          },
        },
        3200
      );
      if (r.status === 404) return false;
      if (!r.ok) continue;
      const json: any = await r.json();
      return Boolean(json && json.stream && Array.isArray(json.stream.sources) && json.stream.sources.length > 0);
    } catch {
      // Try fallback host
    }
  }
  return "unknown";
}
