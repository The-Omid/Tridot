import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  Evidence,
  Goal,
  ProjectElement,
  RulePack,
  SessionDoc,
  SessionState,
  SkillId,
  SkillLevel,
  TrailEntry,
} from "@tridot/core";
import { normalizeSessionDoc } from "@tridot/core";

export interface KVStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

/** Atomic JSON-on-disk store rooted at `.tridot/` (or the extension's storage). */
export class FileStore implements KVStore {
  constructor(private readonly root: string) {}

  private pathOf(key: string): string {
    return join(this.root, `${key}.json`);
  }

  async read(key: string): Promise<string | null> {
    try {
      return await readFile(this.pathOf(key), "utf8");
    } catch {
      return null;
    }
  }

  async write(key: string, value: string): Promise<void> {
    const target = this.pathOf(key);
    await mkdir(dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await writeFile(tmp, value, "utf8");
    await rename(tmp, target);
  }
}

export class MemoryStore implements KVStore {
  private data = new Map<string, string>();
  async read(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }
  async write(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
}

export interface PersistedState {
  schema: 2;
  session: SessionState | null;
  goals: Goal[];
  rulePacks: RulePack[];
  skills: Partial<Record<SkillId, SkillLevel>>;
  elements: ProjectElement[];
  evidence: Evidence[];
  trail: TrailEntry[];
  /** The durable session brief: goals, rules and history outlive a session. */
  doc: SessionDoc | null;
  /** The project profile last detected, so the brief can hint at real commands. */
  profile: PersistedProfile | null;
}

/** The slice of the detected project profile the session keeps. */
export interface PersistedProfile {
  name: string;
  packageManager: string | null;
  correctnessCommand: string | null;
  witnessCommand: string | null;
}

export function emptyState(): PersistedState {
  return {
    schema: 2,
    session: null,
    goals: [],
    rulePacks: [],
    skills: { S1: "observe", S2: "observe", S3: "observe", S4: "observe", S5: "observe", S6: "observe", S7: "observe" },
    elements: [],
    evidence: [],
    trail: [],
    doc: null,
    profile: null,
  };
}

const STATE_KEY = "state";

export async function loadState(store: KVStore): Promise<PersistedState> {
  const raw = await store.read(STATE_KEY);
  if (!raw) return emptyState();
  try {
    const parsed = JSON.parse(raw) as { schema?: number } & Partial<Omit<PersistedState, "schema">>;
    // Version 1 files are read as they are: the new fields default and the
    // session document is absent until the developer starts one.
    if (parsed.schema !== 1 && parsed.schema !== 2) return emptyState();
    return {
      ...emptyState(),
      ...parsed,
      schema: 2,
      goals: parsed.goals ?? [],
      rulePacks: parsed.rulePacks ?? [],
      elements: parsed.elements ?? [],
      evidence: parsed.evidence ?? [],
      trail: parsed.trail ?? [],
      doc: normalizeSessionDoc(parsed.doc, Date.now()),
      profile: normalizeProfile(parsed.profile),
    };
  } catch {
    return emptyState();
  }
}

function normalizeProfile(input: unknown): PersistedProfile | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Partial<PersistedProfile>;
  if (typeof raw.name !== "string" || !raw.name) return null;
  const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
  return {
    name: raw.name,
    packageManager: str(raw.packageManager),
    correctnessCommand: str(raw.correctnessCommand),
    witnessCommand: str(raw.witnessCommand),
  };
}


export async function saveState(store: KVStore, state: PersistedState): Promise<void> {
  await store.write(STATE_KEY, JSON.stringify(state, null, 2));
}
