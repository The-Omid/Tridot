import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * TypeScript sources import sibling modules with a `.js` specifier (required by
 * NodeNext). esbuild does not resolve that to `.ts`, so map it back here.
 */
const tsFromJs = {
  name: "ts-from-js",
  setup(build) {
    build.onResolve({ filter: /\.js$/ }, (args) => {
      if (!args.importer) return null;
      const candidate = join(dirname(args.importer), args.path.replace(/\.js$/, ".ts"));
      return existsSync(candidate) ? { path: candidate } : null;
    });
  },
};

await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  sourcemap: true,
  minify: false,
  logLevel: "info",
  plugins: [tsFromJs],
});
