import {
  canPropose,
  canRunSkill,
  remaining,
  spend,
  stableId,
  type Goal,
  type RulePack,
  type SessionState,
  type SkillId,
  type SkillLevel,
} from "@tridot/core";
import type { ContextEngine } from "@tridot/context";
import type { ChatMessage, ToolCall } from "@tridot/provider";
import type { VerificationResult } from "@tridot/verify";
import { buildSystemPrompt, buildUserPrompt } from "./prompt.js";
import { allDotsGreen, describeDots, riskOf, type Proposal } from "./proposal.js";
import { decideRepair } from "./repair.js";
import { ThreeDotEngine } from "./three-dot.js";
import { executeTool, TOOL_DEFS, type AgentHost, type ChatBackend, type ProposedEdit } from "./tools.js";

export type VerifyFn = (input: {
  path: string;
  content: string;
  goal: Goal | null;
  intent: string;
}) => Promise<VerificationResult[]>;

export interface AgentRunRequest {
  intent: string;
  session: SessionState;
  goal?: Goal | null;
  goals?: Goal[];
  activePath?: string | null;
  rulePacks?: RulePack[];
  skillLevels?: Partial<Record<SkillId, SkillLevel>>;
  maxSteps?: number;
  contextBudgetChars?: number;
  host: AgentHost;
  verify: VerifyFn;
}

export interface TranscriptEntry {
  role: "system" | "user" | "assistant" | "tool";
  text: string;
  at: number;
}

export interface AgentRun {
  status: "proposal" | "message" | "blocked" | "exhausted" | "error";
  message: string;
  proposal?: Proposal;
  steps: number;
  repairs: number;
  session: SessionState;
  transcript: TranscriptEntry[];
}

export interface AgentDeps {
  backend: ChatBackend;
  engine: ThreeDotEngine;
  context: ContextEngine;
  now?: () => number;
}

/**
 * Skill levels gate what the agent may claim. Isolation below "suggest" and
 * done-checks below "apply" mean the corresponding dot stays unproven rather
 * than being quietly assumed.
 */
export function applySkillGate(
  results: VerificationResult[],
  levels: Partial<Record<SkillId, SkillLevel>>,
): { kept: VerificationResult[]; blocked: Array<{ dot: number; reason: string }> } {
  const blocked: Array<{ dot: number; reason: string }> = [];
  const kept = results.filter((result) => {
    const skill: SkillId = result.dot === 0 ? "S2" : result.dot === 1 ? "S3" : "S6";
    const gate = canRunSkill(levels, skill);
    if (!gate.ok) {
      blocked.push({ dot: result.dot, reason: gate.reason });
      return false;
    }
    return true;
  });
  return { kept, blocked };
}

/**
 * The proposal-only agent loop. It may read, search and propose; it may never
 * write. Each model call spends one unit of session budget, repairs are capped,
 * and a proposal comes back with its dots and the evidence ids behind them.
 */
export class AgentLoop {
  constructor(private readonly deps: AgentDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  async run(request: AgentRunRequest): Promise<AgentRun> {
    const transcript: TranscriptEntry[] = [];
    const at = () => this.now();
    let session = request.session;

    const gate = canPropose(session);
    if (!gate.ok) {
      return { status: "blocked", message: gate.reason, steps: 0, repairs: 0, session, transcript };
    }

    const goals = request.goals ?? (request.goal ? [request.goal] : []);
    const skillLevels = request.skillLevels ?? {};
    this.deps.engine.setPolicy({ now: this.now() });

    const pack = this.deps.context.pack(request.intent, {
      pathHint: request.activePath ?? undefined,
      budgetChars: request.contextBudgetChars ?? 12_000,
    });

    const promptInput = {
      intent: request.intent,
      goal: request.goal ?? null,
      goals,
      activePath: request.activePath ?? null,
      pack,
      rulePacks: request.rulePacks ?? [],
      session,
      skillLevels,
    };

    const messages: ChatMessage[] = [
      { role: "system", content: buildSystemPrompt(promptInput) },
      { role: "user", content: buildUserPrompt(promptInput) },
    ];
    transcript.push({ role: "user", text: request.intent, at: at() });

    const maxSteps = request.maxSteps ?? session.budget;
    let steps = 0;
    let repairs = 0;

    while (steps < maxSteps) {
      if (remaining(session) <= 0) break;

      session = spend(session, 1);
      steps++;

      let result;
      try {
        result = await this.deps.backend.complete({
          messages,
          tools: TOOL_DEFS,
          temperature: 0.1,
        });
      } catch (err) {
        return {
          status: "error",
          message: `Model call failed: ${(err as Error).message}`,
          steps,
          repairs,
          session,
          transcript,
        };
      }

      transcript.push({ role: "assistant", text: result.text, at: at() });
      messages.push({ role: "assistant", content: result.text, tool_calls: result.toolCalls });

      if (result.toolCalls.length === 0) {
        return {
          status: "message",
          message: result.text || "The model returned no proposal.",
          steps,
          repairs,
          session,
          transcript,
        };
      }

      let pendingEdit: ProposedEdit | null = null;
      for (const call of result.toolCalls) {
        if (call.name === "propose_edit") {
          const outcome = await executeTool(call.name, call.arguments, request.host);
          messages.push(toolMessage(call, outcome.content));
          transcript.push({ role: "tool", text: `propose_edit ${describeCall(call)}`, at: at() });
          if (outcome.isError || !outcome.edit) {
            messages.push({ role: "user", content: `That proposal was rejected: ${outcome.content}` });
            continue;
          }
          pendingEdit = outcome.edit;
          break;
        }
        const outcome = await executeTool(call.name, call.arguments, request.host);
        messages.push(toolMessage(call, outcome.content));
        transcript.push({
          role: "tool",
          text: `${call.name} ${describeCall(call)}: ${outcome.content.slice(0, 120)}`,
          at: at(),
        });
      }

      if (!pendingEdit) continue;

      const element = this.deps.engine.upsert({ path: pendingEdit.path });
      const original = await request.host.readFile(pendingEdit.path);
      const rawResults = await request.verify({
        path: pendingEdit.path,
        content: pendingEdit.content,
        goal: request.goal ?? null,
        intent: request.intent,
      });
      const { kept, blocked } = applySkillGate(rawResults, skillLevels);
      const failing = kept.filter((r) => !r.pass);
      const passing = failing.length === 0 && kept.length > 0;
      const dots = this.deps.engine.preview(
        element.id,
        kept.map((r) => ({ ...r, producer: "proposal" })),
        element.version + 1,
      );

      if (passing && allDotsGreen(dots)) {
        const proposal = this.buildProposal({
          elementId: element.id,
          elementPath: pendingEdit.path,
          goal: request.goal ?? null,
          edit: pendingEdit,
          original,
          results: kept,
          dots,
          repairs,
        });
        transcript.push({
          role: "assistant",
          text: `Proposal ready ${describeDots(dots)} (risk ${proposal.risk})`,
          at: at(),
        });
        return { status: "proposal", message: proposal.rationale, proposal, steps, repairs, session, transcript };
      }

      const decision = decideRepair({
        failures: failing,
        attempt: repairs,
        budgetRemaining: remaining(session),
      });
      const blockedNote = blocked.length
        ? ` Some dots cannot be proven at the current skill level: ${blocked.map((b) => b.reason).join(" ")}`
        : "";

      if (!decision.retry) {
        const proposal = this.buildProposal({
          elementId: element.id,
          elementPath: pendingEdit.path,
          goal: request.goal ?? null,
          edit: pendingEdit,
          original,
          results: kept,
          dots,
          repairs,
        });
        return {
          status: "proposal",
          message: `${decision.guidance}${blockedNote}`,
          proposal,
          steps,
          repairs,
          session,
          transcript,
        };
      }

      repairs++;
      messages.push({
        role: "user",
        content: `${decision.guidance}${blockedNote} Dots: ${describeDots(dots)}. Return a corrected full-file proposal with propose_edit.`,
      });
    }

    return {
      status: "exhausted",
      message: `Stopped after ${steps} steps without a green proposal.`,
      steps,
      repairs,
      session,
      transcript,
    };
  }

  private buildProposal(input: {
    elementId: string;
    elementPath: string;
    goal: Goal | null;
    edit: ProposedEdit;
    original: string | null;
    results: VerificationResult[];
    dots: Proposal["dots"];
    repairs: number;
  }): Proposal {
    const passes = input.results.length > 0 && input.results.every((r) => r.pass);
    const files = [{ path: input.edit.path, original: input.original, next: input.edit.content }];
    return {
      id: stableId(input.elementPath, input.edit.content, this.now()),
      createdAt: this.now(),
      elementId: input.elementId,
      elementPath: input.elementPath,
      goal: input.goal,
      files,
      rationale:
        input.edit.rationale ||
        `Edit ${input.elementPath} to satisfy: ${input.goal?.text ?? "the intent"}.`,
      risk: riskOf(files, passes),
      verifications: input.results,
      dots: input.dots,
      evidenceIds: input.dots.flatMap((d) => d.evidenceIds),
      repairs: input.repairs,
    };
  }
}

function toolMessage(call: ToolCall, content: string): ChatMessage {
  return { role: "tool", content, tool_call_id: call.id, name: call.name };
}

function describeCall(call: ToolCall): string {
  try {
    const args = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
    return typeof args.path === "string" ? args.path : typeof args.query === "string" ? args.query : "";
  } catch {
    return "";
  }
}
