// npm run check-live: the live catalog with no key, and a made up key refused before any search runs.
// Spends nothing.
import { specstreamTools, SpecStreamError } from "../src/specstream-tools.js";

const opts = { toolCallId: "live-check", messages: [], context: {} } as never;
const tools = specstreamTools({ apiKey: "made-up-key" });

const found = (await tools.catalogLookup.execute!({ topic: "new trucking companies in Texas", limit: 3 }, opts)) as {
  lists: { title: string; rows: number | null; priceUsd: number | null; page: string }[];
};
console.log("catalogLookup, no key:");
for (const list of found.lists) console.log(`  ${list.title}: ${list.rows?.toLocaleString("en-US")} rows, $${list.priceUsd}  ${list.page}`);

try {
  await tools.webSearch.execute!({ query: "vercel ai sdk tools" }, opts);
  throw new Error("expected a 401 for a made up key");
} catch (error) {
  if (!(error instanceof SpecStreamError) || error.status !== 401) throw error;
  console.log(`webSearch, made up key: ${error.status} ${error.code}. Set SPECSTREAM_API_KEY to search.`);
}
