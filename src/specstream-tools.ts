// SpecStream tools for the Vercel AI SDK: live web search, page reads and the ready data catalog.
// Server side only: the key comes from SPECSTREAM_API_KEY (or the apiKey option) and never reaches a browser.
//
//   webSearch      POST /v1/web-search, fast tier: $1 per 1,000 searches of up to 10 results
//   extractUrl     POST /v1/extract: one page's main text as Markdown, $0.80 per 1,000 pages read
//   catalogLookup  GET /v1/data/lists/search: SpecStream's ready data lists on a topic, free, no key
import { tool } from "ai";
import { z } from "zod";

export interface SpecStreamToolsOptions {
  /** Defaults to process.env.SPECSTREAM_API_KEY. */
  apiKey?: string;
  /** Defaults to https://api.specstream.ai; change it only to point at a test server. */
  baseUrl?: string;
  /** Characters of page text a tool returns to the model (default 12,000). */
  maxTextChars?: number;
}

interface SourceIn {
  url?: string;
  title?: string | null;
  site?: string | null;
  snippet?: string | null;
  published?: string | null;
}

export class SpecStreamError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(`SpecStream ${status} ${code}: ${message}`);
  }
}

export function specstreamTools(options: SpecStreamToolsOptions = {}) {
  if (typeof window !== "undefined") throw new Error("specstreamTools runs on the server only: it holds your SpecStream key.");
  const base = (options.baseUrl ?? process.env.SPECSTREAM_API_BASE ?? "https://api.specstream.ai").replace(/\/+$/, "");
  const maxText = options.maxTextChars ?? 12_000;

  async function call(path: string, init: RequestInit & { keyed?: boolean } = {}): Promise<Record<string, unknown>> {
    const headers = new Headers(init.headers);
    if (init.keyed !== false) {
      const key = options.apiKey ?? process.env.SPECSTREAM_API_KEY;
      if (!key) throw new SpecStreamError(401, "missing_api_key", "Set SPECSTREAM_API_KEY. Create a key at https://specstream.ai/workspace");
      headers.set("Authorization", `Bearer ${key}`);
    }
    if (init.body) headers.set("Content-Type", "application/json");
    for (let attempt = 0; ; attempt++) {
      const reply = await fetch(base + path, { ...init, headers });
      if (reply.ok) return (await reply.json()) as Record<string, unknown>;
      if ((reply.status === 503 || reply.status === 429) && attempt < 2) {
        // The account's calls for the minute are used: wait as told, then send again.
        const wait = Math.min(Number(reply.headers.get("Retry-After") ?? 1) || 0, 10);
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        continue;
      }
      const error = ((await reply.json().catch(() => ({}))) as { error?: { code?: string; type?: string; message?: string } }).error ?? {};
      throw new SpecStreamError(reply.status, error.code ?? error.type ?? "error", error.message ?? reply.statusText);
    }
  }

  const webSearch = tool({
    description:
      "Search the live web. Returns ranked sources (url, title, site, snippet, published date) and, when a page states a single answer, that answer with the page it was read from. Cite the url of each fact you use.",
    inputSchema: z.object({
      query: z.string().min(1).max(2000).describe("What to search for, in everyday words, any language"),
      num: z.number().int().min(1).max(10).optional().describe("How many sources, 1 to 10 (default 10)"),
    }),
    execute: async ({ query, num }, { abortSignal }) => {
      const reply = await call("/v1/web-search", {
        method: "POST",
        body: JSON.stringify({ q: query, speed: "fast", num: num ?? 10 }),
        signal: abortSignal,
      });
      const data = (reply.data ?? {}) as { sources?: SourceIn[]; answer?: { value?: string; page?: string } | null };
      return {
        answer: data.answer?.value ? { value: data.answer.value, page: data.answer.page ?? null } : null,
        sources: (data.sources ?? [])
          .filter((s) => s && s.url)
          .map((s) => ({ url: s.url as string, title: s.title ?? "", site: s.site ?? "", snippet: s.snippet ?? "", published: s.published ?? null })),
      };
    },
  });

  const extractUrl = tool({
    description:
      "Read one web page, PDF, Word or Excel file and return its main text as Markdown, without menus or ads. Give a query to keep only the passages that answer it.",
    inputSchema: z.object({
      url: z.string().url().describe("The page to read"),
      query: z.string().max(2000).optional().describe("Keep only the passages that answer this"),
    }),
    execute: async ({ url, query }, { abortSignal, toolCallId }) => {
      const reply = await call("/v1/extract", {
        method: "POST",
        // One key per tool call: a retried call replays the paid read.
        headers: { "Idempotency-Key": `ai-sdk:${toolCallId}`.slice(0, 128) },
        body: JSON.stringify({ urls: [url], format: "markdown", ...(query ? { query, max_chars: 4000 } : {}) }),
        signal: abortSignal,
      });
      const page = ((reply.data as { results?: Record<string, unknown>[] } | undefined)?.results ?? [])[0] ?? {};
      const ok = page.status === "ok";
      return {
        url: String(page.url ?? url),
        status: String(page.status ?? "error"),
        title: (page.title as string | null) ?? "",
        published: (page.published as string | null) ?? null,
        text: ok ? String(page.text ?? "").slice(0, maxText) : "",
      };
    },
  });

  const catalogLookup = tool({
    description:
      "Find SpecStream's ready data lists on a topic (companies, permits, tenders, trucking carriers, FDA, SEC filings and more): each list's title, page, row count and price. Use it when the user wants a whole dataset rather than a web search.",
    inputSchema: z.object({
      topic: z.string().min(2).max(200).describe("The kind of records wanted, such as 'new trucking companies in Texas'"),
      limit: z.number().int().min(1).max(10).optional(),
    }),
    execute: async ({ topic, limit }, { abortSignal }) => {
      const params = new URLSearchParams({ q: topic, limit: String(limit ?? 5) });
      const reply = await call(`/v1/data/lists/search?${params}`, { keyed: false, signal: abortSignal });
      const lists = (reply.lists as Record<string, unknown>[] | undefined) ?? [];
      return {
        lists: lists.map((l) => ({
          title: String(l.title ?? ""),
          page: `https://specstream.ai${String(l.page ?? "")}`,
          rows: typeof l.rows === "number" ? l.rows : null,
          priceUsd: typeof l.price_usd === "number" ? l.price_usd : null,
          weeklyFeedUsdPerMonth: typeof l.feed_usd_month === "number" ? l.feed_usd_month : null,
        })),
      };
    },
  });

  return { webSearch, extractUrl, catalogLookup };
}
