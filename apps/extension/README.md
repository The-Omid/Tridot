# Tridot

Developer-driven AI coding for VS Code with three dots: **Correctness**, **Context**, **Goal**.

Tridot proposes; you apply. Nothing is written to your files until you accept a ghost step, and every dot claim is backed by evidence produced by a real check.

## What it does

- **Three dots beside every file.**
  - Correctness: does the file's own verification hold (syntax, the project's check command)?
  - Context: does it obey the rule packs and stay inside the session scope?
  - Goal: does it serve an active goal with a witness?
- **Ghost steps.** The agent proposes a change with its rationale and the checks it ran. You accept or reject it; the previous version is snapshotted, so a revert is one command.
- **A session brief that lasts.** Describe the project in your own words. Tridot extracts goals, rules, project-wide constraints, check commands and scope, and keeps that story in `.tridot/state.json` for the life of the repository. Closing a session never throws it away.
- **Conversational updates.** Mid-project, describe what changed ("add a rule: never log access tokens", "the export lives under `src/export/`") and Tridot proposes a revision to the brief. Additions apply; changing or removing a rule you already agreed to waits for your explicit yes; the pinned Tridot rules can never be removed. Every revision is undoable and keeps a readable history.

## Getting started

1. Install the extension and open a folder.
2. Open the Tridot sidebar (Activity Bar) and press **Start session**.
3. In the **Session skill** card, describe the project, for example:

   > We are building a checkout for a storefront. A guest can pay with a saved card
   > (witness: POST /checkout returns 201). Never log card numbers. Run `pnpm test`.

4. Review the preview: what will be applied, what is kept for your yes, and what is blocked. Press **Apply and start session**.
5. Press **Propose for this file** to get a ghost step checked against those goals and rules.

No model key is required to compose a session: the offline reading handles English and Persian descriptions. With a provider configured, the session skill reads the description with the model for better goals and witnesses.

## Model provider

Open **Tridot: Settings** and set:

- **Base URL** — any OpenAI-compatible endpoint (`https://api.openai.com/v1`, a gateway, or `http://localhost:11434/v1` for Ollama).
- **Model** — the model name the endpoint expects.
- **API key** — stored in VS Code Secret Storage, never in settings or in the repository.

Local endpoints work without a key. A remote endpoint without a key falls back to the offline reading rather than failing.

## Commands

| Command | What it does |
| --- | --- |
| `Tridot: Compose Session from a Description` | Opens the session composer |
| `Tridot: Update Session from a Description` | Opens the composer for an existing brief |
| `Tridot: Undo Last Session Change` | Restores the previous brief revision |
| `Tridot: Start Session` / `Close Session` | Opens / closes the working session (the brief stays) |
| `Tridot: Propose for This File` | Runs one ghost step for the active file |
| `Tridot: Accept Proposal` / `Reject Proposal` / `Revert Last Change` | The apply loop |
| `Tridot: Settings` | Provider, budget, checks and skills |

## What is stored

Everything lives in `.tridot/state.json` inside the workspace: the session, the brief (goals, rules, constraints, scope, checks), the trail and evidence. The API key is the only thing kept outside it, in VS Code Secret Storage.

No source code is sent anywhere unless you configured a provider and asked for a step; in that case only the prompt context needed for that step is sent.

## Requirements

VS Code 1.95 or newer. An OpenAI-compatible endpoint is optional.

## Development

```bash
pnpm install
pnpm build        # bundles the extension into apps/extension/dist
pnpm test         # 161 tests across the workspace
pnpm package:vsix # builds tridot-0.2.0.vsix
```
