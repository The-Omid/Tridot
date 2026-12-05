import { ToolCallAccumulator } from "./tools.js";
import type { CompletionResult, StreamEvent, Usage } from "./types.js";

/** Fold a stream into one result, exactly as a non-streaming call would return. */
export async function collect(events: AsyncIterable<StreamEvent>): Promise<CompletionResult> {
  const accumulator = new ToolCallAccumulator();
  let text = "";
  let usage: Usage = { promptTokens: 0, completionTokens: 0 };
  let finishReason: string | null = null;

  for await (const event of events) {
    switch (event.type) {
      case "text":
        text += event.text;
        break;
      case "tool_call_delta":
        accumulator.apply(event.index, {
          id: event.id,
          name: event.name,
          argumentsDelta: event.argumentsDelta,
        });
        break;
      case "usage":
        usage = event.usage;
        break;
      case "done":
        finishReason = event.finishReason;
        break;
    }
  }

  return { text, toolCalls: accumulator.result(), usage, finishReason };
}
