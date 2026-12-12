import { CORS_HEADERS, handleEdgeRequest, type EdgeEnv } from "../../server/edgeApiHandler";

const PROXIED_JS_FILES = new Set([
  "/js/bundle.js",
  "/js/bundle-jw.js",
  "/js/xk7m9p2.js",
  "/js/adgeo.js",
  "/js/hls.min.js",
  "/js/p2pml.min.js",
]);

export const onRequest = async (context: {
  request: Request;
  env: EdgeEnv;
  next: () => Promise<Response>;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Response> => {
  const url = new URL(context.request.url);
  if (PROXIED_JS_FILES.has(url.pathname) || url.pathname.startsWith("/js/wasm/")) {
    try {
      return await handleEdgeRequest(context.request, context.env, context.waitUntil);
    } catch {
      return new Response("/* Asset temporarily busy */", {
        status: 503,
        headers: { "Retry-After": "2", "Cache-Control": "no-store", ...CORS_HEADERS },
      });
    }
  }
  return context.next();
};
