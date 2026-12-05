# Conventions

## Guards (added after a mistake repeated)
- Before finishing, stop the servers and background commands you started; long-lived work goes in a job or the preview.

## Verification
- `pnpm verify` runs typecheck, all workspace tests (165) and the extension build; it takes about 13 seconds. Use it as the single gate.
- `cd apps/extension && npm run package:vsix` rebuilds `tridot-<version>.vsix`; repackage after any `src/` change or the artifact is stale.
- `pnpm install` needs `strictDepBuilds: false` in `pnpm-workspace.yaml` (already set). Without it install aborts with ERR_PNPM_IGNORED_BUILDS for esbuild.

## Session model
- A session budget of `0` means unlimited and is the default; `remaining` returns `Infinity`. Do not clamp it back to 1 in settings normalization.
