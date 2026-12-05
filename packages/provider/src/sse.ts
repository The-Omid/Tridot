/**
 * Incremental Server-Sent Events parser.
 *
 * Accepts arbitrary chunk boundaries and returns complete `data:` payloads.
 * Comment lines and `event:`/`id:` fields are ignored; OpenAI-compatible
 * gateways only use `data:`.
 */
export class SseParser {
  private buffer = "";
  private done = false;

  push(chunk: string): string[] {
    if (this.done) return [];
    this.buffer += chunk;
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) >= 0) {
      let line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line === "") continue;
      if (line.startsWith(":")) continue;
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trimStart();
      if (payload === "[DONE]") {
        this.done = true;
        this.buffer = "";
        return out;
      }
      out.push(payload);
    }
    return out;
  }

  get finished(): boolean {
    return this.done;
  }
}
