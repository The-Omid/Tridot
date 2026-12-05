import type { Presence } from "@tridot/core";

/**
 * Presence is the product's gate: Tridot only proposes while the developer is
 * actually in the editor. Any edit or selection change is activity; a quiet
 * period is "resting", and the panel says so instead of nudging.
 */
export class PresenceTracker {
  private lastActivity: number;

  constructor(
    private idleMs = 60_000,
    now = Date.now(),
  ) {
    this.lastActivity = now;
  }

  setIdleMs(idleMs: number): void {
    this.idleMs = idleMs;
  }

  noteActivity(now = Date.now()): void {
    this.lastActivity = now;
  }

  presence(now = Date.now()): Presence {
    return now - this.lastActivity <= this.idleMs ? "driving" : "resting";
  }

  idleFor(now = Date.now()): number {
    return Math.max(0, now - this.lastActivity);
  }
}
