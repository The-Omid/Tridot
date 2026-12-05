import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import {
  collect,
  CostMeter,
  OpenAICompatClient,
  probeProvider,
  SseParser,
  ToolCallAccumulator,
  chooseTier,
  estimateCost,
  costOf,
  safeParseArguments,
} from "../src/index.js";

let server: Server;
let baseUrl = "";
let requestCount = 0;
let failNext = 0;

function sse(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requestCount++;
      const url = req.url ?? "";
      if (url.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mock-1" }, { id: "mock-2" }] }));
        return;
      }
      if (failNext > 0) {
        failNext--;
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "boom" }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
      const wantsJson = body.response_format?.type === "json_object";

      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(sse({ choices: [{ delta: { role: "assistant", content: "Hel" } }] }));
        res.write(sse({ choices: [{ delta: { content: "lo" } }] }));
        res.write(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "call_a", type: "function", function: { name: "write_file", arguments: "" } },
                  ],
                },
              },
            ],
          }),
        );
        res.write(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, function: { arguments: '{"path":"a.ts",' } },
                  ],
                },
              },
            ],
          }),
        );
        res.write(
          sse({
            choices: [
              { delta: { tool_calls: [{ index: 0, function: { arguments: '"text":"x"}' } }] }, finish_reason: "tool_calls" },
            ],
          }),
        );
        res.write(sse({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 } }));
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      if (hasTools) {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    { id: "call_1", type: "function", function: { name: "tridot_noop", arguments: '{"reason":"probe"}' } },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 6 },
          }),
        );
        return;
      }
      if (wantsJson) {
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: '{"ok":true}' }, finish_reason: "stop" }],
            usage: { prompt_tokens: 8, completion_tokens: 4 },
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});

afterAll(() => {
  server.close();
});

function client(): OpenAICompatClient {
  return new OpenAICompatClient({ baseUrl, apiKey: "test", model: "mock-model", maxRetries: 1 });
}

describe("sse parsing", () => {
  it("handles arbitrary chunk boundaries", () => {
    const p = new SseParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\n\ndata: {"b":2}\n\n')).toEqual(['{"a":1}', '{"b":2}']);
    expect(p.push("data: [DONE]\n\n")).toEqual([]);
    expect(p.finished).toBe(true);
  });

  it("ignores comments and blank lines", () => {
    const p = new SseParser();
    expect(p.push(": keep-alive\n\ndata: x\n\n")).toEqual(["x"]);
  });
});

describe("tool call accumulation", () => {
  it("joins split arguments in order", () => {
    const acc = new ToolCallAccumulator();
    acc.apply(0, { id: "c1", name: "write" });
    acc.apply(0, { argumentsDelta: '{"a":' });
    acc.apply(0, { argumentsDelta: "1}" });
    expect(acc.result()).toEqual([{ id: "c1", name: "write", arguments: '{"a":1}' }]);
    expect(safeParseArguments('{"a":1}')).toEqual({ a: 1 });
    expect(safeParseArguments("not json")).toEqual({});
  });
});

describe("streaming client", () => {
  it("streams text and a complete tool call with usage", async () => {
    const result = await collect(client().stream({ messages: [{ role: "user", content: "hi" }] }));
    expect(result.text).toBe("Hello");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]!.name).toBe("write_file");
    expect(JSON.parse(result.toolCalls[0]!.arguments)).toEqual({ path: "a.ts", text: "x" });
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 20 });
    expect(result.finishReason).toBe("tool_calls");
  });

  it("returns a plain completion with usage", async () => {
    const result = await client().complete({ messages: [{ role: "user", content: "hi" }] });
    expect(result.text).toBe("ok");
    expect(result.usage.promptTokens).toBe(5);
  });

  it("retries a 500 and still succeeds", async () => {
    failNext = 1;
    const before = requestCount;
    const result = await client().complete({ messages: [{ role: "user", content: "retry" }] });
    expect(result.text).toBe("ok");
    expect(requestCount - before).toBe(2);
  });

  it("lists models", async () => {
    expect(await client().listModels()).toEqual(["mock-1", "mock-2"]);
  });
});

describe("capability probe", () => {
  it("reports what the endpoint actually supports", async () => {
    const report = await probeProvider(client());
    expect(report.reachable).toBe(true);
    expect(report.streaming).toBe(true);
    expect(report.tools).toBe(true);
    expect(report.jsonMode).toBe(true);
    expect(report.usageReporting).toBe(true);
    expect(report.models).toContain("mock-1");
  });
});

describe("routing and cost", () => {
  it("routes small simple prompts to the fast tier", () => {
    expect(chooseTier({ promptChars: 500, needsTools: false, complexity: "low" }).tier).toBe("fast");
  });

  it("routes large repair work to the deep tier", () => {
    expect(
      chooseTier({ promptChars: 40_000, needsTools: true, complexity: "high" }).tier,
    ).toBe("deep");
  });

  it("meters spend against a ceiling", () => {
    const meter = new CostMeter(0.001);
    meter.add("gpt-4o-mini", { promptTokens: 1000, completionTokens: 1000 });
    expect(meter.totalUsd).toBeGreaterThan(0);
    expect(meter.canAfford(1)).toBe(false);
  });

  it("prices known and unknown models", () => {
    expect(costOf("gpt-4o", { promptTokens: 1_000_000, completionTokens: 0 })).toBe(2.5);
    expect(costOf("mystery-model", { promptTokens: 1_000_000, completionTokens: 0 })).toBe(1);
    expect(estimateCost("gpt-4o-mini", 4000, 100)).toBeGreaterThan(0);
  });
});
