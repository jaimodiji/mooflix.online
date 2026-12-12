import {
  CORS_HEADERS,
  handleEdgeRequest,
  handleLiveSitemap,
  type EdgeEnv,
} from "./edgeApiHandler";

const PROXIED_JS_FILES = new Set([
  "/js/bundle.js",
  "/js/bundle-jw.js",
  "/js/xk7m9p2.js",
  "/js/adgeo.js",
  "/js/hls.min.js",
  "/js/p2pml.min.js",
]);

interface ExecutionContextLike {
  waitUntil?: (promise: Promise<unknown>) => void;
}

export default {
  async fetch(
    request: Request,
    env: EdgeEnv = {},
    ctx?: ExecutionContextLike
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const waitUntil =
      ctx && typeof ctx.waitUntil === "function"
        ? (p: Promise<unknown>) => ctx.waitUntil!(p)
        : undefined;

    if (pathname === "/sitemap-live.xml") {
      try {
        return await handleLiveSitemap(env);
      } catch {
        return new Response("<?xml version=\"1.0\" encoding=\"UTF-8\"?><urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\"></urlset>", {
          status: 503,
          headers: { "Content-Type": "application/xml; charset=utf-8", "Retry-After": "5", ...CORS_HEADERS },
        });
      }
    }

    const isProxiedJs =
      PROXIED_JS_FILES.has(pathname) || pathname.startsWith("/js/wasm/");

    const isEdgeApiRoute =
      pathname.startsWith("/api/") ||
      pathname === "/health" ||
      pathname.startsWith("/papi/") ||
      pathname.startsWith("/player/") ||
      isProxiedJs;

    if (isEdgeApiRoute) {
      try {
        return await handleEdgeRequest(request, env, waitUntil);
      } catch {
        if (pathname.startsWith("/api/") || pathname.startsWith("/papi/")) {
          return new Response(
            JSON.stringify({ ok: false, error: "Service temporarily busy" }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Retry-After": "2",
                "Cache-Control": "no-store",
                ...CORS_HEADERS,
              },
            }
          );
        }
        return new Response("/* Service temporarily busy */", {
          status: 503,
          headers: {
            "Retry-After": "2",
            "Cache-Control": "no-store",
            ...CORS_HEADERS,
          },
        });
      }
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
