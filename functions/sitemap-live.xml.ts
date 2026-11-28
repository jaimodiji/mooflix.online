import { handleLiveSitemap, type EdgeEnv } from "../server/edgeApiHandler";

export const onRequestGet = async (context: { env: EdgeEnv }): Promise<Response> => {
  return handleLiveSitemap(context.env);
};
