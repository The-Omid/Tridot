import type { OpenAICompatClient } from "./client.js";
import type { StreamEvent } from "./types.js";

export interface CapabilityReport {
  reachable: boolean;
  model: string;
  streaming: boolean;
  tools: boolean;
  jsonMode: boolean;
  usageReporting: boolean;
  models: string[];
  notes: string[];
  checkedAt: number;
}

const PROBE_TOOL = {
  name: "tridot_noop",
  description: "A no-op probe tool. Call it with reason='probe'.",
  parameters: {
    type: "object",
    properties: { reason: { type: "string" } },
    required: ["reason"],
  },
};

/**
 * Capabilities differ wildly across "OpenAI-compatible" gateways: many ignore
 * tools, drop usage, or fail on stream_options. Probe once per endpoint+model
 * and cache the report; the agent loop then degrades instead of crashing.
 */
export async function probeProvider(
  client: OpenAICompatClient,
  report: (msg: string) => void = () => {},
): Promise<CapabilityReport> {
  const notes: string[] = [];
  const result: CapabilityReport = {
    reachable: false,
    model: client.model,
    streaming: false,
    tools: false,
    jsonMode: false,
    usageReporting: false,
    models: [],
    notes,
    checkedAt: Date.now(),
  };

  try {
    result.models = await client.listModels();
    if (result.models.length === 0) notes.push("Model list is empty; model names cannot be validated.");
  } catch (err) {
    notes.push(`Model list unavailable: ${(err as Error).message}`);
  }

  const signal = AbortSignal.timeout(30_000);

  try {
    const nonStream = await client.complete({
      messages: [
        { role: "system", content: "Reply with the single word: ok" },
        { role: "user", content: "ping" },
      ],
      maxTokens: 16,
      signal,
    });
    result.reachable = true;
    result.usageReporting = nonStream.usage.promptTokens > 0;
    if (!result.usageReporting) notes.push("Gateway does not report token usage.");
  } catch (err) {
    notes.push(`Chat probe failed: ${(err as Error).message}`);
    return result;
  }

  try {
    const streamed = await consume(
      client.stream({
        messages: [{ role: "user", content: "Say: ok" }],
        maxTokens: 16,
        signal,
      }),
    );
    result.streaming = streamed.text.length > 0 || streamed.events > 0;
    if (!result.streaming) notes.push("Streaming returned no events.");
  } catch (err) {
    notes.push(`Streaming probe failed: ${(err as Error).message}`);
  }

  try {
    const withTool = await client.complete({
      messages: [{ role: "user", content: "Call tridot_noop with reason=probe." }],
      tools: [PROBE_TOOL],
      maxTokens: 64,
      signal,
    });
    result.tools = withTool.toolCalls.length > 0;
    if (!result.tools) notes.push("Tools accepted but not called; tool use may be unsupported.");
  } catch (err) {
    notes.push(`Tool probe failed: ${(err as Error).message}`);
  }

  try {
    const json = await client.complete({
      messages: [
        { role: "system", content: 'Respond with exactly {"ok":true} and nothing else.' },
        { role: "user", content: "json" },
      ],
      responseFormat: { type: "json_object" },
      maxTokens: 24,
      signal,
    });
    result.jsonMode = /"ok"\s*:\s*true/.test(json.text);
    if (!result.jsonMode) notes.push("JSON mode not honoured.");
  } catch (err) {
    notes.push(`JSON probe failed: ${(err as Error).message}`);
  }

  report(`Probe: ${result.reachable ? "reachable" : "unreachable"}, streaming=${result.streaming}, tools=${result.tools}, json=${result.jsonMode}`);
  return result;
}

async function consume(events: AsyncIterable<StreamEvent>): Promise<{ text: string; events: number }> {
  let text = "";
  let count = 0;
  for await (const event of events) {
    count++;
    if (event.type === "text") text += event.text;
  }
  return { text, events: count };
}
