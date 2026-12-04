# SpecStream tools for the Vercel AI SDK

Three tools for `generateText`, `streamText` and agents in [AI SDK 7](https://ai-sdk.dev): live web search, page reads as Markdown, and a lookup of SpecStream's ready data lists. One file, [`src/specstream-tools.ts`](src/specstream-tools.ts), with `fetch` and `zod` only.

```ts
import { generateText, stepCountIs } from "ai";
import { specstreamTools } from "./src/specstream-tools.js";

const { text } = await generateText({
  model,
  tools: specstreamTools(),          // reads SPECSTREAM_API_KEY on the server
  stopWhen: stepCountIs(6),
  prompt: "Which new trucking companies registered in Texas this month? Cite sources.",
});
```

| Tool | Input | Returns to the model | Price |
|---|---|---|---|
| `webSearch` | `query`, `num` (1 to 10) | `sources`: url, title, site, snippet, published; and `answer` with its page when a page states one | $1 per 1,000 searches (fast tier) |
| `extractUrl` | `url`, `query` (optional) | `url`, `status`, `title`, `published`, `text` as Markdown, cut to `maxTextChars` | $0.80 per 1,000 pages read |
| `catalogLookup` | `topic`, `limit` | `lists`: title, page, rows, priceUsd, weeklyFeedUsdPerMonth | free, no key |

## Server side only

The key comes from `SPECSTREAM_API_KEY` or the `apiKey` option, on the server: `specstreamTools()` throws if it is ever bundled into a browser, and no tool returns the key, the price or the request id to the model. Use the tools in a route handler, a server action or a Node script.

Each tool also:

* waits as told and sends again when SpecStream answers 503 or 429 with `Retry-After`;
* passes the AI SDK's `abortSignal`, so a cancelled generation stops its calls;
* sends `Idempotency-Key: ai-sdk:<toolCallId>` on a page read, so a retried tool call replays the paid read;
* turns null titles, sites, snippets and dates into empty strings or null, so the model always gets the same shape;
* refuses bad input in its `zod` schema before any call (an empty query, 11 sources, a URL that is not one).

`catalogLookup` searches SpecStream's 326,361 ready data lists (194.4M rows across 73 families, December 2, 2026), such as [new trucking companies in Texas](https://specstream.ai/data/carriers/new/texas); a list is bought whole on its page, and its weekly feed price is in `weeklyFeedUsdPerMonth`.

## Check it live without a key

```bash
npm install
npm run check-live
```

```
catalogLookup, no key:
  New trucking companies in Texas: 1,323 rows, $66.15  https://specstream.ai/data/carriers/new/texas
webSearch, made up key: 401 invalid_token. Set SPECSTREAM_API_KEY to search.
```

The catalog lookup is free and a made up key is refused before any search runs, so the check spends nothing.

## Run the example agent

```bash
export SPECSTREAM_API_KEY=...         # https://specstream.ai/workspace, $2 of credit with no card
export AI_MODEL=provider/model        # any model id your AI Gateway serves, with its key
npm run example "What changed in the EU AI Act timeline this year?"
```

## Test

```bash
npm test        # tsc, then node --test
```

The tests run each tool against a local stand-in for the SpecStream API, then run `generateText` with the AI SDK's `MockLanguageModelV4`, which calls `webSearch` and `catalogLookup` in one step and answers from their results. They cover the fast tier body and the key header, null fields, a search with no sources, a 503 sent again, a page cut to `maxTextChars` with its idempotency key, a blocked page, a catalog lookup sent with no key and null counts, a refused and a missing key, and schema refusals. They need no key and spend nothing. Passed on Node 22 with `ai` 7.0.187, `zod` 4.6.7 and TypeScript 5.9 (`tsc --noEmit` clean).

For a full Next.js chat app on these tools, see [vercel-ai-sdk-specstream](https://github.com/specstream/vercel-ai-sdk-specstream).

## Prices

| | Price |
|---|---|
| Fast search (`speed: "fast"`), up to 10 results | $1 per 1,000 searches, 937 ms median over 6,548 live calls in the 7 days to December 1, 2026 |
| Default search, with a cited answer when the question has one | $5 per 1,000 searches |
| Extract, a page read as Markdown | $0.80 per 1,000 pages read |
| Free credit on sign up | $2, which is 2,000 fast searches or 2,500 pages read, no card |
| [Monthly Pro Pass](https://specstream.ai/v1/billing/credit-plans/checkout?plan=starter) | $49 a month: 5,000 ready list rows a month and $49 of API credit |

SpecStream is the live web data engine: first on WideSearch and 99 on SimpleQA Verified ([benchmarks](https://specstream.ai/benchmarks)).

## Links

* AI SDK docs on SpecStream: [specstream.ai/docs/vercel-ai-sdk](https://specstream.ai/docs/vercel-ai-sdk)
* Data catalog: [specstream.ai/data](https://specstream.ai/data)
* Search API: [specstream.ai/search-api](https://specstream.ai/search-api)
* Extract API: [specstream.ai/extract-api](https://specstream.ai/extract-api)
* API reference: [specstream.ai/docs/api](https://specstream.ai/docs/api)
* Prices: [specstream.ai/pricing](https://specstream.ai/pricing)
* Get a key: [specstream.ai/workspace](https://specstream.ai/workspace)

## Related data and plans

* Side by side: [SerpApi alternative](https://specstream.ai/alternatives/serpapi), [Exa alternative](https://specstream.ai/alternatives/exa), [Tavily alternative](https://specstream.ai/alternatives/tavily), [Firecrawl alternative](https://specstream.ai/alternatives/firecrawl)
* Open samples with DOIs: [SpecStream tools](https://zenodo.org/records/23904369) and [Open Web Authority 100K](https://zenodo.org/records/24798026)
* API reference, quickstarts and the MCP server: [specstream.ai/docs](https://specstream.ai/docs)
* Every request ready to run in Postman: [SpecStream API collection](https://www.postman.com/specstream-9463290/specstream/collection/b1o0cmn/specstream-api)
* Ready datasets searched in plain words: [dataset finder](https://specstream.ai/tools/dataset-finder)
* Current offers: [specstream.ai/deals](https://specstream.ai/deals)
* Monthly plans: Starter $49, Growth $199 and Scale $499, each fee paid back as API credit; Enterprise from $2,500 a month. Every new account starts with $2 of credit, no card: [specstream.ai/pricing](https://specstream.ai/pricing)

## License

MIT
