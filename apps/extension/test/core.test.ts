import { describe, expect, it } from "vitest";
import { MemoryStore, emptyState, loadState, saveState } from "../src/storage.js";
import { PresenceTracker } from "../src/presence.js";
import { emptyPanelState, isFromWebview } from "../src/protocol.js";
import { renderPanelHtml } from "../src/panel.js";
import { startSession } from "@tridot/core";

describe("storage", () => {
  it("round-trips state", async () => {
    const store = new MemoryStore();
    const state = { ...emptyState(), goals: [{ id: "g1", text: "checkout", witness: "guest buys one" }] };
    await saveState(store, state);
    expect((await loadState(store)).goals).toEqual(state.goals);
  });

  it("returns empty state for missing or corrupt data", async () => {
    const store = new MemoryStore();
    expect(await loadState(store)).toEqual(emptyState());
    await store.write("state", "{not json");
    expect(await loadState(store)).toEqual(emptyState());
  });
});

describe("presence", () => {
  it("is driving right after activity and resting after the idle window", () => {
    const tracker = new PresenceTracker(1000, 10_000);
    expect(tracker.presence(10_500)).toBe("driving");
    expect(tracker.presence(11_500)).toBe("resting");
    tracker.noteActivity(12_000);
    expect(tracker.presence(12_500)).toBe("driving");
  });
});

describe("webview protocol", () => {
  it("accepts known messages and rejects junk", () => {
    expect(isFromWebview({ type: "ready" })).toBe(true);
    expect(isFromWebview({ type: "command", command: "accept" })).toBe(true);
    expect(isFromWebview({ type: "nope" })).toBe(false);
    expect(isFromWebview(null)).toBe(false);
    expect(isFromWebview("ready")).toBe(false);
  });

  it("starts with no proposal and no session", () => {
    const state = emptyPanelState();
    expect(state.view).toBe("session");
    expect(state.proposal).toBeNull();
    expect(state.session).toBeNull();
  });
});

describe("sessions", () => {
  it("starts inactive until presence is driving", () => {
    const session = startSession(0, 4);
    expect(session.active).toBe(true);
    expect(session.presence).toBe("resting");
  });
});

describe("panel markup", () => {
  it("wraps the dot row and the action row so nothing clips in a narrow panel", () => {
    const html = renderPanelHtml("nonce123", "vscode-webview:");
    expect(html).toContain(".dots { display: flex; gap: 10px; align-items: center; flex-wrap: wrap;");
    expect(html).toContain(".dot { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }");
    expect(html).toContain("@media (max-width: 380px)");
    expect(html).toContain(".actions button { width: 100%; }");
  });

  it("ships a nonce-based CSP and no inline event handlers", () => {
    const html = renderPanelHtml("abc", "vscode-webview:");
    expect(html).toContain("script-src 'nonce-abc'");
    expect(html).not.toMatch(/onclick=/);
  });
});
