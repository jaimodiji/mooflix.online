import { handleEdgeRequest, type EdgeEnv } from "../../server/edgeApiHandler";

export const onRequest = async (context: { request: Request; env: EdgeEnv }): Promise<Response> => {
  return handleEdgeRequest(context.request, context.env);
};
