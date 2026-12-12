import { CORS_HEADERS, handleEdgeRequest, type EdgeEnv } from "../../server/edgeApiHandler";

export const onRequest = async (context: {
  request: Request;
  env: EdgeEnv;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Response> => {
  try {
    return await handleEdgeRequest(context.request, context.env, context.waitUntil);
  } catch {
    return new Response("/* Player temporarily busy */", {
      status: 503,
      headers: { "Retry-After": "2", "Cache-Control": "no-store", ...CORS_HEADERS },
    });
  }
};
