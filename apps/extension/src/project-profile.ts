/**
 * Auto-detect the nature of the project (language, package manager, test and
 * build commands) from its manifest and lock files, so the developer never has
 * to type check commands by hand. The pure core works on a plain file map; the
 * extension only supplies the IO.
 */

export interface ProjectProfile {
  /** Short human name, e.g. "Node · TypeScript (npm)". */
  name: string;
  languages: string[];
  packageManager: string | null;
  /** Check command that should keep the Correctness dot green. */
  correctnessCommand: string | null;
  /** Command that proves the goal (build / typecheck), when one exists. */
  witnessCommand: string | null;
  /** Files the detection relied on, shown to the developer. */
  evidence: string[];
}

export type ProfileFiles = Record<string, string | null>;

/** Parse package.json scripts into the profile, ignoring anything unreadable. */
function fromPackageJson(raw: string | null | undefined, files: ProfileFiles): ProjectProfile | null {
  if (!raw) return null;
  let pkg: { scripts?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(raw);
  } catch {
    return null;
  }
  const scripts = pkg.scripts ?? {};
  const has = (name: string) => name in files; // null content = exists but unreadable
  const pm =
    has("pnpm-lock.yaml") ? "pnpm" :
    has("yarn.lock") ? "yarn" :
    has("bun.lock") || has("bun.lockb") ? "bun" :
    "npm";
  const run = (script: string) => (pm === "npm" ? `npm run ${script}` : `${pm} ${script}`);
  const testScript = scripts.test && !/^(echo|error)/.test(scripts.test) ? scripts.test : null;
  const typecheck = scripts.typecheck ?? null;
  const build = scripts.build && !/^(tsc|true|exit 0)\s*$/.test(scripts.build) ? scripts.build : null;
  const witnessScript = typecheck ?? build;
  const deps = JSON.stringify({ d: pkg.devDependencies ?? {} });
  const isTs = deps.includes('"typescript"');
  const languages = [isTs ? "TypeScript" : "JavaScript"];
  if (deps.includes('"react"')) languages.push("React");
  return {
    name: `Node · ${isTs ? "TypeScript" : "JavaScript"} (${pm})`,
    languages,
    packageManager: pm,
    correctnessCommand: testScript ? run("test") : null,
    witnessCommand: witnessScript ? run(typecheck ? "typecheck" : "build") : null,
    evidence: ["package.json"],
  };
}

/**
 * Pure detection. `files` maps workspace-root file names to their content;
 * a key present with null content means the file exists but is unreadable.
 * Absent key means the file does not exist.
 */
export function profileFromFiles(files: ProfileFiles): ProjectProfile | null {
  const candidates: ProjectProfile[] = [];
  const pkg = fromPackageJson(files["package.json"] ?? null, files);
  if (pkg) candidates.push(pkg);
  if (files["pyproject.toml"] != null || files["requirements.txt"] != null) {
    candidates.push({
      name: "Python",
      languages: ["Python"],
      packageManager: "uv.lock" in files ? "uv" : "poetry.lock" in files ? "poetry" : "pip",
      correctnessCommand: "python -m pytest",
      witnessCommand: null,
      evidence: [files["pyproject.toml"] != null ? "pyproject.toml" : "requirements.txt"],
    });
  }
  if (files["go.mod"] != null) {
    candidates.push({
      name: "Go",
      languages: ["Go"],
      packageManager: "go",
      correctnessCommand: "go test ./...",
      witnessCommand: "go build ./...",
      evidence: ["go.mod"],
    });
  }
  if (files["Cargo.toml"] != null) {
    candidates.push({
      name: "Rust",
      languages: ["Rust"],
      packageManager: "cargo",
      correctnessCommand: "cargo test",
      witnessCommand: "cargo build",
      evidence: ["Cargo.toml"],
    });
  }
  if (files["pom.xml"] != null || files["build.gradle"] != null || files["build.gradle.kts"] != null) {
    const maven = files["pom.xml"] != null;
    candidates.push({
      name: "Java",
      languages: ["Java"],
      packageManager: maven ? "maven" : "gradle",
      correctnessCommand: maven ? "mvn test" : "gradle test",
      witnessCommand: maven ? "mvn package" : "gradle build",
      evidence: [maven ? "pom.xml" : "build.gradle"],
    });
  }
  if (files["Gemfile"] != null) {
    candidates.push({
      name: "Ruby",
      languages: ["Ruby"],
      packageManager: "bundler",
      correctnessCommand: "bundle exec rake test",
      witnessCommand: null,
      evidence: ["Gemfile"],
    });
  }
  if (files["composer.json"] != null) {
    candidates.push({
      name: "PHP",
      languages: ["PHP"],
      packageManager: "composer",
      correctnessCommand: "vendor/bin/phpunit",
      witnessCommand: null,
      evidence: ["composer.json"],
    });
  }
  // The first detected stack wins; the developer can still correct it on the
  // Settings page.
  return candidates[0] ?? null;
}

/** IO surface the controller fills in with the VS Code FS API. */
export interface ProfileIO {
  read(name: string): Promise<string | null>;
}

const PROFILE_FILES = [
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "go.mod",
  "Cargo.toml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "Gemfile",
  "composer.json",
  // Lock files only need to exist; a null content marks their presence.
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "uv.lock",
  "poetry.lock",
];

export async function detectProjectProfile(io: ProfileIO): Promise<ProjectProfile | null> {
  const entries = await Promise.all(
    PROFILE_FILES.map(async (name) => [name, await io.read(name)] as const),
  );
  const files: ProfileFiles = {};
  for (const [name, content] of entries) {
    if (content !== null) files[name] = content;
  }
  return profileFromFiles(files);
}
