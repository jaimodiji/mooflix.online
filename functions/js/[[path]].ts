import { handleEdgeRequest, type EdgeEnv } from "../../server/edgeApiHandler";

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
}): Promise<Response> => {
  const url = new URL(context.request.url);
  if (PROXIED_JS_FILES.has(url.pathname) || url.pathname.startsWith("/js/wasm/")) {
    return handleEdgeRequest(context.request, context.env);
  }
  return context.next();
};
