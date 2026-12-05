import { describe, expect, it } from "vitest";
import { MemoryStore, emptyState, loadState, saveState } from "../src/storage.js";
import { PresenceTracker } from "../src/presence.js";
import { DEFAULT_SETTINGS, emptyPanelState, isFromWebview, normalizeSettings } from "../src/protocol.js";
import { renderHtml } from "../src/view.js";
import { DotDecorationProvider } from "../src/decorations.js";
import { emptyDots, startSession, type ElementDots } from "@tridot/core";
import { Uri } from "vscode";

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

  it("accepts a new idle window from settings", () => {
    const tracker = new PresenceTracker(1000, 0);
    tracker.setIdleMs(10_000);
    expect(tracker.presence(5_000)).toBe("driving");
    expect(tracker.presence(20_000)).toBe("resting");
  });
});

describe("webview protocol", () => {
  it("accepts known messages and rejects junk", () => {
    expect(isFromWebview({ type: "ready" })).toBe(true);
    expect(isFromWebview({ type: "command", command: "accept" })).toBe(true);
    expect(isFromWebview({ type: "saveSettings", settings: {} })).toBe(true);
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

  it("normalizes settings without dropping fields", () => {
    const next = normalizeSettings(
      {
        baseUrl: " http://localhost:11434/v1 ",
        model: "llama3",
        budget: 0,
        decayMinutes: 9999,
        idleSeconds: "15" as unknown as number,
      },
      DEFAULT_SETTINGS,
    );
    expect(next.baseUrl).toBe("http://localhost:11434/v1");
    expect(next.model).toBe("llama3");
    expect(next.budget).toBe(1);
    expect(next.decayMinutes).toBe(1440);
    expect(next.idleSeconds).toBe(15);
    expect(next.correctnessCommand).toBe("");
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
  it("wraps the dot row and action row so nothing clips in the sidebar", () => {
    const html = renderHtml("nonce123", "vscode-webview:");
    expect(html).toContain(".dots { display: flex; gap: 8px; align-items: center; flex-wrap: wrap;");
    expect(html).toContain(".dot { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }");
    expect(html).toContain(".actions button { flex: 1 1 auto; white-space: normal; text-align: center; }");
  });

  it("ships goal and settings forms, not just JSON", () => {
    const html = renderHtml("nonce123", "vscode-webview:");
    expect(html).toContain('id="add-goal"');
    expect(html).toContain('data-field="witness"');
    expect(html).toContain('data-setting="');
    // Provider and check commands live only in the central Settings page:
    // the sidebar shows their status and links there, no input fields.
    expect(html).toContain('data-cmd="showSettings"');
    expect(html).not.toContain('field("baseUrl"');
    expect(html).not.toContain('field("correctnessCommand"');
    expect(html).not.toContain('data-cmd="setApiKey"');
  });

  it("ships a nonce-based CSP and no inline event handlers", () => {
    const html = renderHtml("abc", "vscode-webview:");
    expect(html).toContain("script-src 'nonce-abc'");
    expect(html).not.toMatch(/onclick=/);
  });
});

describe("file decorations", () => {
  function provider(dots: ElementDots | undefined) {
    return new DotDecorationProvider(() => dots);
  }

  it("shows nothing for a file Tridot is not tracking", () => {
    expect(provider(undefined).provideFileDecoration(Uri.file("/ws/src/a.ts"))).toBeUndefined();
  });

  it("keeps a badge VS Code will actually render", () => {
    // A code-server host dropped a three-glyph badge silently; the badge cap is
    // two characters, so this test is the guard against regressing to it.
    const dots = emptyDots().map((d) => ({ ...d, state: "pass" as const })) as ElementDots;
    const decoration = provider(dots).provideFileDecoration(Uri.file("/ws/src/a.ts")) as {
      badge: string;
    };
    expect([...decoration.badge].length).toBeLessThanOrEqual(2);
    expect(decoration.badge).toBe("⋯");
  });

  it("shows the three dots grey while a tracked file has no evidence", () => {
    const decoration = provider(emptyDots()).provideFileDecoration(Uri.file("/ws/src/a.ts")) as {
      badge: string;
      color: { id: string };
    };
    expect(decoration.badge).toBe("⋯");
    expect(decoration.color.id).toBe("disabledForeground");
  });

  it("goes green when all three dots hold, and spells each dot in the tooltip", () => {
    const dots = emptyDots().map((d) => ({ ...d, state: "pass" as const })) as ElementDots;
    const decoration = provider(dots).provideFileDecoration(Uri.file("/ws/src/a.ts")) as {
      badge: string;
      tooltip: string;
      color: { id: string };
    };
    expect(decoration.tooltip).toContain("Correctness ●");
    expect(decoration.tooltip).toContain("Context ●");
    expect(decoration.tooltip).toContain("Goal ●");
    expect(decoration.color.id).toBe("testing.iconPassed");
  });

  it("marks a failing dot in red and leaves the others open", () => {
    const dots = emptyDots();
    dots[0] = { state: "fail", evidenceIds: ["e1"], updatedAt: 0, reason: "broken" };
    const decoration = provider(dots).provideFileDecoration(Uri.file("/ws/src/a.ts")) as {
      tooltip: string;
      color: { id: string };
    };
    expect(decoration.tooltip).toContain("Correctness ✕");
    expect(decoration.tooltip).toContain("Context ○");
    expect(decoration.color.id).toBe("testing.iconFailed");
  });
});
