import { CORS_HEADERS, handleEdgeRequest, type EdgeEnv } from "../../server/edgeApiHandler";

export const onRequest = async (context: {
  request: Request;
  env: EdgeEnv;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Response> => {
  try {
    return await handleEdgeRequest(context.request, context.env, context.waitUntil);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Sports API temporarily busy" }), {
      status: 503,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Retry-After": "2",
        "Cache-Control": "no-store",
        ...CORS_HEADERS,
      },
    });
  }
};
