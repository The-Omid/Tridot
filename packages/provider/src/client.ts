import { SseParser } from "./sse.js";
import { ToolCallAccumulator } from "./tools.js";
import {
  ProviderError,
  type ChatRequest,
  type CompletionResult,
  type ProviderConfig,
  type StreamEvent,
  type Usage,
} from "./types.js";

const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/**
 * A single OpenAI-compatible client. Works with OpenAI, Azure-style gateways,
 * OpenRouter, Ollama, vLLM, LM Studio and anything else that speaks
 * `POST /chat/completions`, streaming or not.
 */
export class OpenAICompatClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: ProviderConfig) {
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  get model(): string {
    return this.config.model;
  }

  get baseUrl(): string {
    return normalizeBaseUrl(this.config.baseUrl);
  }

  private url(path: string): string {
    return `${normalizeBaseUrl(this.config.baseUrl)}${path}`;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream, application/json",
      ...this.config.headers,
    };
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;
    return headers;
  }

  private body(request: ChatRequest, stream: boolean): string {
    return JSON.stringify({
      model: this.config.model,
      messages: request.messages,
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      ...(request.tools && request.tools.length
        ? {
            tools: request.tools.map((t) => ({
              type: "function",
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }
        : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
      ...(request.responseFormat ? { response_format: request.responseFormat } : {}),
    });
  }

  private async postWithRetry(request: ChatRequest, stream: boolean): Promise<Response> {
    const maxRetries = this.config.maxRetries ?? 2;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error("request timed out")),
        this.config.timeoutMs ?? 120_000,
      );
      const onAbort = () => controller.abort(request.signal?.reason);
      request.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const res = await this.fetchImpl(this.url("/chat/completions"), {
          method: "POST",
          headers: this.headers(),
          body: this.body(request, stream),
          signal: controller.signal,
        });
        if (res.ok) return res;
        const text = await res.text().catch(() => "");
        if (!RETRY_STATUS.has(res.status) || attempt === maxRetries) {
          throw new ProviderError(
            `Provider returned ${res.status}: ${text.slice(0, 300)}`,
            res.status,
            text,
          );
        }
        lastError = new ProviderError(`Provider returned ${res.status}`, res.status, text);
        await backoff(attempt);
      } catch (err) {
        if (request.signal?.aborted) throw err;
        if (err instanceof ProviderError && !RETRY_STATUS.has(err.status ?? 0)) throw err;
        lastError = err;
        if (attempt === maxRetries) break;
        await backoff(attempt);
      } finally {
        clearTimeout(timeout);
        request.signal?.removeEventListener("abort", onAbort);
      }
    }
    if (lastError instanceof Error) throw lastError;
    throw new ProviderError("Provider request failed");
  }

  async *stream(request: ChatRequest): AsyncGenerator<StreamEvent, void, void> {
    const res = await this.postWithRetry({ ...request, stream: true }, true);
    if (!res.body) throw new ProviderError("Provider returned an empty body");

    const parser = new SseParser();
    const accumulator = new ToolCallAccumulator();
    let usage: Usage = { promptTokens: 0, completionTokens: 0 };
    let finishReason: string | null = null;
    const decoder = new TextDecoder();

    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const payloads = parser.push(decoder.decode(value, { stream: true }));
        for (const payload of payloads) {
          let json: any;
          try {
            json = JSON.parse(payload);
          } catch {
            continue;
          }
          if (json.usage) {
            usage = {
              promptTokens: json.usage.prompt_tokens ?? 0,
              completionTokens: json.usage.completion_tokens ?? 0,
            };
          }
          const choice = json.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finishReason = choice.finish_reason;
          const delta = choice.delta ?? {};
          if (typeof delta.content === "string" && delta.content.length > 0) {
            yield { type: "text", text: delta.content };
          }
          for (const call of delta.tool_calls ?? []) {
            const index = call.index ?? 0;
            accumulator.apply(index, {
              id: call.id,
              name: call.function?.name,
              argumentsDelta: call.function?.arguments,
            });
            yield {
              type: "tool_call_delta",
              index,
              id: call.id ?? undefined,
              name: call.function?.name ?? undefined,
              argumentsDelta: call.function?.arguments ?? undefined,
            };
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (usage.promptTokens || usage.completionTokens) yield { type: "usage", usage };
    yield { type: "done", finishReason };
  }

  async complete(request: ChatRequest): Promise<CompletionResult> {
    const res = await this.postWithRetry({ ...request, stream: false }, false);
    const json = (await res.json()) as any;
    const choice = json.choices?.[0];
    if (!choice) throw new ProviderError("Provider returned no choices");
    const message = choice.message ?? {};
    const toolCalls = (message.tool_calls ?? []).map((call: any, index: number) => ({
      id: call.id ?? `call_${index}`,
      name: call.function?.name ?? "",
      arguments: call.function?.arguments ?? "{}",
    }));
    return {
      text: typeof message.content === "string" ? message.content : "",
      toolCalls,
      usage: {
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
      },
      finishReason: choice.finish_reason ?? null,
    };
  }

  async listModels(): Promise<string[]> {
    const res = await this.fetchImpl(this.url("/models"), {
      headers: this.headers(),
    });
    if (!res.ok) throw new ProviderError(`Model list failed: ${res.status}`, res.status);
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    return (json.data ?? []).map((m) => m.id ?? "").filter(Boolean);
  }
}

function backoff(attempt: number): Promise<void> {
  const ms = Math.min(2000, 200 * 2 ** attempt) + Math.floor(Math.random() * 50);
  return new Promise((resolve) => setTimeout(resolve, ms));
}
