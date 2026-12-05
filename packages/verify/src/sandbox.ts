import { createContext, runInContext, type Context } from "node:vm";

export interface SandboxOptions {
  timeoutMs?: number;
  /** Values exposed to the snippet, e.g. input data or a `test` helper. */
  globals?: Record<string, unknown>;
  /** Capture console output for the evidence artifact. */
  captureConsole?: boolean;
}

export interface SandboxResult {
  ok: boolean;
  value?: unknown;
  error?: string;
  logs: string[];
  durationMs: number;
  /** True when the vm hit its timeout. */
  timedOut: boolean;
}

/**
 * Execute untrusted snippet code in a bare vm context.
 *
 * This is a *containment* boundary, not a security boundary: it removes
 * require/process/fetch and enforces a wall-clock timeout, which is what a
 * verification snippet needs. Anything that must not run on the host belongs in
 * a child process or worker, never here.
 */
export function runInSandbox(code: string, options: SandboxOptions = {}): SandboxResult {
  const logs: string[] = [];
  const sandbox: Record<string, unknown> = {
    ...options.globals,
    __result: undefined,
  };

  if (options.captureConsole !== false) {
    sandbox.console = {
      log: (...args: unknown[]) => logs.push(args.map(format).join(" ")),
      error: (...args: unknown[]) => logs.push(`ERROR ${args.map(format).join(" ")}`),
      warn: (...args: unknown[]) => logs.push(`WARN ${args.map(format).join(" ")}`),
    };
  }

  const context: Context = createContext(sandbox);
  const started = Date.now();
  try {
    runInContext(code, context, {
      timeout: options.timeoutMs ?? 2000,
      displayErrors: true,
      filename: "tridot-verify.js",
    });
    return {
      ok: true,
      value: sandbox.__result,
      logs,
      durationMs: Date.now() - started,
      timedOut: false,
    };
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      ok: false,
      error: message,
      logs,
      durationMs: Date.now() - started,
      timedOut: /script execution timed out/i.test(message),
    };
  }
}

export function sandboxHasNoHostAccess(): string[] {
  const probes: Array<[string, string]> = [
    ["require", "typeof require !== 'undefined'"],
    ["process", "typeof process !== 'undefined'"],
    ["fetch", "typeof fetch !== 'undefined'"],
    ["Buffer", "typeof Buffer !== 'undefined'"],
  ];
  const leaked: string[] = [];
  for (const [name, expression] of probes) {
    const result = runInSandbox(`__result = ${expression};`);
    if (result.ok && result.value === true) leaked.push(name);
  }
  return leaked;
}

function format(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
