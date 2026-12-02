// npm run example "Which new trucking companies registered in Texas this month, and what do the lists cost?"
// Set SPECSTREAM_API_KEY and AI_MODEL (an AI Gateway model id such as "provider/model"), plus that gateway's key.
import { generateText, stepCountIs } from "ai";
import { specstreamTools } from "../src/specstream-tools.js";

const question = process.argv.slice(2).join(" ") || "What changed in the EU AI Act timeline this year? Cite your sources.";
const model = process.env.AI_MODEL;
if (!model) throw new Error("Set AI_MODEL to the model id to use.");

const result = await generateText({
  model,
  tools: specstreamTools(),
  stopWhen: stepCountIs(6),
  system: "Answer from the tools' results only, and cite the url of each fact.",
  prompt: question,
});

console.log(result.text);
for (const step of result.steps) for (const call of step.toolCalls) console.log(`  tool: ${call.toolName} ${JSON.stringify(call.input)}`);
