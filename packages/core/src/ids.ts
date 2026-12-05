import { createHash } from "node:crypto";

/** Stable short id so the same logical thing keeps the same id across runs. */
export function stableId(...parts: Array<string | number>): string {
  return createHash("sha1").update(parts.join("\u0000")).digest("hex").slice(0, 12);
}

export function evidenceKey(elementId: string, kind: string, title: string): string {
  return stableId(elementId, kind, title);
}

export function formatStamp(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}
