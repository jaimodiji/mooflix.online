import { handleEdgeRequest } from "../../server/edgeApiHandler";

function normalizeNetlifyPath(pathname: string): string {
  if (pathname.startsWith("/.netlify/functions/api")) {
    const stripped = pathname.slice("/.netlify/functions/api".length);
    return stripped.startsWith("/") ? stripped : `/${stripped}`;
  }
  return pathname;
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const normalizedPath = normalizeNetlifyPath(url.pathname);
  if (normalizedPath !== url.pathname) {
    url.pathname = normalizedPath;
    const rewrittenReq = new Request(url.toString(), req);
    return handleEdgeRequest(rewrittenReq, {
      TMDB_API_KEY: process.env.TMDB_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    });
  }
  return handleEdgeRequest(req, {
    TMDB_API_KEY: process.env.TMDB_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  });
}
