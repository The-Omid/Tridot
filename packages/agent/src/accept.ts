import { Trail, type Evidence } from "@tridot/core";
import type { AgentHost } from "./tools.js";
import type { Proposal } from "./proposal.js";
import type { ThreeDotEngine } from "./three-dot.js";

export interface AcceptDeps {
  host: AgentHost;
  engine: ThreeDotEngine;
  trail: Trail;
  now?: () => number;
}

export interface AcceptResult {
  applied: string[];
  evidence: Evidence[];
  /** Element version after the write. */
  versions: Record<string, number>;
}

/**
 * The only write path in the product. It snapshots first (so revert is a
 * restore), bumps the element version, writes, then records the proposal's
 * verifications as evidence against the *new* version. If a write fails midway
 * the trail still holds every original.
 */
export async function acceptProposal(proposal: Proposal, deps: AcceptDeps): Promise<AcceptResult> {
  const now = deps.now?.() ?? Date.now();
  const applied: string[] = [];
  const evidence: Evidence[] = [];
  const versions: Record<string, number> = {};

  for (const file of proposal.files) {
    deps.trail.push({
      kind: "snapshot",
      target: file.path,
      summary: `before proposal ${proposal.id}`,
      snapshot: file.original ?? "",
      at: now,
    });
    await deps.host.writeFile(file.path, file.next);

    const current = deps.engine.upsert({ path: file.path });
    const updated = deps.engine.upsert({ path: file.path, version: current.version + 1 });
    applied.push(file.path);
    versions[file.path] = updated.version;

    for (const result of proposal.verifications) {
      evidence.push(
        deps.engine.record(updated.id, {
          kind: result.kind,
          dot: result.dot,
          pass: result.pass,
          summary: result.summary,
          artifact: result.artifact,
          producer: `proposal:${proposal.id}`,
          key: `${result.kind}:${result.dot}`,
        }),
      );
    }

    deps.trail.push({
      kind: "apply",
      target: file.path,
      summary: `applied proposal ${proposal.id} (${proposal.risk} risk)`,
      at: now,
    });
  }

  return { applied, evidence, versions };
}

export function rejectProposal(proposal: Proposal, trail: Trail, reason = "rejected by developer"): void {
  trail.push({
    kind: "proposal",
    target: proposal.elementPath,
    summary: `${reason}: ${proposal.id}`,
  });
}

/** Undo the last accepted change to a file from the trail snapshot. */
export async function revertFile(
  path: string,
  deps: { host: AgentHost; engine: ThreeDotEngine; trail: Trail },
): Promise<boolean> {
  const snapshot = deps.trail.latestSnapshot(path);
  if (!snapshot || snapshot.snapshot === undefined) return false;
  await deps.host.writeFile(path, snapshot.snapshot);
  const element = deps.engine.upsert({ path });
  deps.engine.upsert({ path, version: element.version + 1 });
  deps.trail.push({ kind: "revert", target: path, summary: `restored snapshot ${snapshot.id}` });
  return true;
}
