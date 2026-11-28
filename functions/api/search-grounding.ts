import { CORS_HEADERS, type EdgeEnv } from "../../server/edgeApiHandler";

export const onRequestOptions = async (): Promise<Response> => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
};

async function callGeminiRest(
  apiKey: string,
  model: string,
  prompt: string,
  options?: { responseMimeType?: string; useGoogleSearch?: boolean }
): Promise<{ text: string | null; chunks: any[] }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload: any = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  };
  if (options?.responseMimeType) {
    payload.generationConfig = { responseMimeType: options.responseMimeType };
  }
  if (options?.useGoogleSearch) {
    payload.tools = [{ google_search: {} }];
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }

  const data: any = await res.json();
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const text = parts
    .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
    .join("")
    .trim();
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  return { text: text || null, chunks };
}

export const onRequestPost = async (context: { request: Request; env: EdgeEnv }): Promise<Response> => {
  try {
    const body: any = await context.request.json().catch(() => ({}));
    const { query, category } = body || {};

    if (!query || typeof query !== "string" || query.trim().length < 2) {
      return new Response(JSON.stringify({ summary: null, sources: [], entity: null }), {
        status: 200,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    const cleanQuery = query.trim();
    const rawKey = (context.env?.GEMINI_API_KEY || "").trim();
    const hasValidKey = Boolean(rawKey && !rawKey.startsWith("AQ.") && (rawKey.startsWith("AIza") || rawKey.length > 30));

    let entity: any = null;
    let summary: string | null = null;
    let webSources: { title: string; url: string }[] = [];

    if (hasValidKey) {
      try {
        const entityRes = await callGeminiRest(
          rawKey,
          "gemini-2.5-flash-lite",
          `Search query: "${cleanQuery}" (category: ${category || "all"}).
Identify the primary movie, TV/web series, or celebrity/star.
Respond with JSON only:
{
  "exactTitle": "exact title or official name",
  "year": "4-digit release year if movie/series or null",
  "type": "movie" | "series" | "star",
  "directorOrStar": "director or lead star if known or null"
}`,
          { responseMimeType: "application/json" }
        );

        const parsed = JSON.parse(entityRes.text || "{}");
        if (parsed && parsed.exactTitle) {
          entity = {
            exactTitle: String(parsed.exactTitle).trim(),
            year: parsed.year ? String(parsed.year).trim() : null,
            type: parsed.type || (category === "movie" ? "movie" : category === "series" ? "series" : null),
            directorOrStar: parsed.directorOrStar || null,
          };
        }
      } catch {
        // Fallback below
      }

      try {
        const grounded = await callGeminiRest(
          rawKey,
          "gemini-2.5-flash",
          `Provide a quick, concise 2-sentence real-time factual overview of "${cleanQuery}". Mention release year/status, lead stars/director or notable works, and key premise. Keep it direct and factual without conversational filler.`,
          { useGoogleSearch: true }
        );
        summary = grounded.text;
        for (const chunk of grounded.chunks) {
          if (chunk?.web?.uri) {
            webSources.push({
              title: chunk.web.title || "Google Search Source",
              url: chunk.web.uri,
            });
          }
        }
      } catch {
        try {
          const fallback = await callGeminiRest(
            rawKey,
            "gemini-2.5-flash-lite",
            `Provide a quick, concise 2-sentence factual overview of "${cleanQuery}".`
          );
          summary = fallback.text;
        } catch {
          // Safe fallback
        }
      }
    }

    if (!entity) {
      const yearMatch = cleanQuery.match(/\b(19\d\d|20\d\d)\b/);
      if (yearMatch) {
        entity = {
          exactTitle: cleanQuery.replace(yearMatch[0], "").replace(/\s+/g, " ").trim(),
          year: yearMatch[1],
          type: category === "series" ? "series" : "movie",
        };
      }
    }

    if (webSources.length === 0) {
      const targetTitle = entity?.exactTitle || cleanQuery;
      const targetYear = entity?.year ? ` ${entity.year}` : "";
      const searchParam = encodeURIComponent(
        `${targetTitle}${targetYear} ${category === "star" ? "actor star" : "movie series"}`
      );
      webSources = [
        { title: `Google: "${targetTitle}${targetYear}"`, url: `https://www.google.com/search?q=${searchParam}` },
        { title: `IMDb: "${targetTitle}"`, url: `https://www.imdb.com/find/?q=${encodeURIComponent(targetTitle)}` },
      ];
    }

    return new Response(
      JSON.stringify({
        summary,
        sources: webSources.slice(0, 4),
        entity,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || "Failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
};
