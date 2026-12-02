// The three tools against a local stand-in for the SpecStream API, alone and inside generateText with a mock model.
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { specstreamTools, SpecStreamError } from "../specstream-tools.js";

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown>;
  headers: IncomingHttpHeaders;
}

const calls: Call[] = [];
const busySeen = new Set<string>();
let server: Server;
let baseUrl = "";

before(async () => {
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ method: req.method ?? "", path: req.url ?? "", body, headers: req.headers });
    const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(payload));
    };
    if (req.url?.startsWith("/v1/data/lists/search")) {
      const q = new URL(req.url, "http://x").searchParams.get("q") ?? "";
      if (q.includes("nothing")) return send(200, { lists: [], next_cursor: null });
      return send(200, {
        lists: [
          { family: "carriers", title: "New trucking companies in Texas", page: "/data/carriers/new/texas", rows: 1323, price_usd: 66.15, key_column: "USDOT number", feed_usd_month: 85.2 },
          { family: "business-licenses", title: "New business licenses in Texas", page: "/data/business-licenses/texas-sales-tax-permits/naics/484110", rows: null, price_usd: null, key_column: null, feed_usd_month: null },
        ],
        next_cursor: "abc",
      });
    }
    if (req.headers.authorization === "Bearer bad-key") return send(401, { error: { code: "invalid_token", message: "SpecStream didn't accept this API key or token." } });
    if (!req.headers.authorization) return send(401, { error: { code: "missing_api_key", message: "Send your API key." } });
    if (req.url === "/v1/web-search") {
      const q = String(body.q);
      if (q.includes("busy") && !busySeen.has(q)) {
        busySeen.add(q);
        return send(503, { error: { code: "rate_limited", message: "Wait." } }, { "Retry-After": "0" });
      }
      if (q.includes("nothing")) return send(200, { data: { answer: null, sources: [], price_usd: 0 } });
      const sources = q.includes("nulls")
        ? [{ url: "https://example.org/a", title: null, site: null, snippet: null, published: null }]
        : [{ url: "https://example.com/1", title: "Result 1", site: "example.com", snippet: "Snippet 1", published: "2026-11-30" }];
      const answer = q.includes("answer") ? { value: "42 units", page: "https://example.com/1" } : null;
      return send(200, { data: { answer, sources, request_id: "r1", price_usd: 0.001 } });
    }
    if (req.url === "/v1/extract") {
      const url = (body.urls as string[])[0];
      const page = url.includes("blocked")
        ? { url, status: "blocked", title: null, text: null, published: null }
        : { url, status: "ok", title: "Page title", text: "# Page\n\n" + "x".repeat(50), published: "2026-11-01" };
      return send(200, { data: { results: [page], price_usd: 0.0008 } });
    }
    send(404, { error: { code: "not_found", message: "No such route." } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());
beforeEach(() => {
  calls.length = 0;
});

const opts = { toolCallId: "call-1", messages: [], context: {} } as never;
const tools = (apiKey = "test-key") => specstreamTools({ apiKey, baseUrl, maxTextChars: 20 });

test("webSearch: fast tier, sources with nulls made safe, answer when there is one", async () => {
  const found = await tools().webSearch.execute!({ query: "answer: units sold" }, opts);
  assert.deepEqual(found, { answer: { value: "42 units", page: "https://example.com/1" }, sources: [{ url: "https://example.com/1", title: "Result 1", site: "example.com", snippet: "Snippet 1", published: "2026-11-30" }] });
  assert.deepEqual(calls[0].body, { q: "answer: units sold", speed: "fast", num: 10 });
  assert.equal(calls[0].headers.authorization, "Bearer test-key");
  const nulls = await tools().webSearch.execute!({ query: "nulls", num: 3 }, opts);
  assert.deepEqual(nulls, { answer: null, sources: [{ url: "https://example.org/a", title: "", site: "", snippet: "", published: null }] });
  assert.deepEqual(await tools().webSearch.execute!({ query: "nothing" }, opts), { answer: null, sources: [] });
});

test("webSearch waits out a 503 and sends again", async () => {
  const found = await tools().webSearch.execute!({ query: "busy hour" }, opts);
  assert.equal((found as { sources: unknown[] }).sources.length, 1);
  assert.equal(calls.length, 2);
});

test("extractUrl: Markdown cut to maxTextChars, a blocked page empty, an idempotency key per tool call", async () => {
  const page = await tools().extractUrl.execute!({ url: "https://example.com/a", query: "pricing" }, opts);
  assert.deepEqual(page, { url: "https://example.com/a", status: "ok", title: "Page title", published: "2026-11-01", text: "# Page\n\nxxxxxxxxxxxx" });
  assert.deepEqual(calls[0].body, { urls: ["https://example.com/a"], format: "markdown", query: "pricing", max_chars: 4000 });
  assert.equal(calls[0].headers["idempotency-key"], "ai-sdk:call-1");
  const blocked = await tools().extractUrl.execute!({ url: "https://blocked.example/x" }, opts);
  assert.deepEqual(blocked, { url: "https://blocked.example/x", status: "blocked", title: "", published: null, text: "" });
});

test("catalogLookup needs no key and keeps null counts as null", async () => {
  const found = await specstreamTools({ apiKey: "", baseUrl }).catalogLookup.execute!({ topic: "new trucking companies texas", limit: 2 }, opts);
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].path, "/v1/data/lists/search?q=new+trucking+companies+texas&limit=2");
  assert.deepEqual((found as { lists: unknown[] }).lists, [
    { title: "New trucking companies in Texas", page: "https://specstream.ai/data/carriers/new/texas", rows: 1323, priceUsd: 66.15, weeklyFeedUsdPerMonth: 85.2 },
    { title: "New business licenses in Texas", page: "https://specstream.ai/data/business-licenses/texas-sales-tax-permits/naics/484110", rows: null, priceUsd: null, weeklyFeedUsdPerMonth: null },
  ]);
});

test("a refused or missing key is a clear error", async () => {
  await assert.rejects(async () => tools("bad-key").webSearch.execute!({ query: "x" }, opts), (e: unknown) => e instanceof SpecStreamError && e.code === "invalid_token");
  const saved = process.env.SPECSTREAM_API_KEY;
  delete process.env.SPECSTREAM_API_KEY;
  await assert.rejects(async () => specstreamTools({ baseUrl }).webSearch.execute!({ query: "x" }, opts), (e: unknown) => e instanceof SpecStreamError && e.status === 401);
  if (saved !== undefined) process.env.SPECSTREAM_API_KEY = saved;
});

test("the input schemas refuse bad input", () => {
  const t = tools();
  const schema = (x: unknown) => x as { safeParse: (v: unknown) => { success: boolean } };
  assert.equal(schema(t.webSearch.inputSchema).safeParse({ query: "" }).success, false);
  assert.equal(schema(t.webSearch.inputSchema).safeParse({ query: "ok", num: 11 }).success, false);
  assert.equal(schema(t.extractUrl.inputSchema).safeParse({ url: "not a url" }).success, false);
});

test("generateText: the model calls the tools and gets their results", async () => {
  let turn = 0;
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      turn++;
      if (turn === 1) {
        return {
          content: [
            { type: "tool-call", toolCallId: "t1", toolName: "webSearch", input: JSON.stringify({ query: "answer: units sold" }) },
            { type: "tool-call", toolCallId: "t2", toolName: "catalogLookup", input: JSON.stringify({ topic: "new trucking companies texas" }) },
          ],
          finishReason: { unified: "tool-calls", raw: "tool_calls" },
          usage,
          warnings: [],
        };
      }
      return { content: [{ type: "text", text: "42 units (https://example.com/1)." }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] };
    },
  });
  const result = await generateText({ model, tools: tools(), stopWhen: stepCountIs(3), prompt: "How many units?" });
  assert.equal(result.text, "42 units (https://example.com/1).");
  const outputs = result.steps[0].toolResults.map((r) => [r.toolName, r.output]);
  assert.equal(outputs.length, 2);
  assert.deepEqual((outputs.find(([name]) => name === "webSearch")?.[1] as { answer: unknown }).answer, { value: "42 units", page: "https://example.com/1" });
  assert.equal(calls.filter((c) => c.path === "/v1/web-search").length, 1);
});
