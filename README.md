# Tridot

Developer-Driven AI Development Environment with Continuous Verification - Human-in-the-loop AI coding and verification extension - Continuous Testing / Live Testing - Architecture Conformance Checking - Requirements Traceability - Verification Status Tracking / Change Impact Analysis (Developer-Driven Incremental Verification)

Tridot is an idea for an **active** style of AI-assisted software development, in which the agent develops only while the developer is engaged in the work.

![Tridot Vscode Extension Preview](./Tridot-Idea-Preview-Vscode-Screenshot.png "Tridot Vscode Extension Preview")

## The Problem

Recent AI-assisted programming often follows a **passive** style:

1. The developer runs a prompt.
2. The agent completes the task after some time.
3. The developer reviews and tests the result.

In this process, the agent may make many mistakes and introduce a great deal of complexity.

## Background

Code intelligence tools were a major help to programmers even before AI. Today, AI has been added to them and powers their suggestions.

Tridot proposes a new development style that builds on this kind of assistance.

## Active Development

The central rule of Tridot is:

> **The agent does not develop anything on its own unless the developer is engaged in development.**

## Project Goal

Every project is defined together with a goal. This goal guides the assistance that the agent provides.

For example, when the developer creates a file, the agent helps complete it based on:

- the **name** of the file;
- its **location** in the project;
- its **nature**;
- its **alignment** with the main goal of the project.

## The Three Dots

Every element of a project, such as a folder, class, method, or document, has three dots. Each dot answers a different question.

| Dot | Focus | Question |
|---|---|---|
| 1 | Correctness | Does the element itself work correctly? |
| 2 | Context | Is it correct within its parent, such as its parent class or its position in the project? |
| 3 | Goal | Has it achieved its result with respect to the project goal? |

## Prototype

`tridot-mvp.html` is a single-file, dependency-free v2 prototype of this idea: open it in a browser, no build step. It keeps the original VS Code look and adds explicit sessions with a proposal budget, clickable evidence on every dot, dot provenance and decay, goal witnesses, rule packs with scope and priority, mock contracts, mutation checks, deterministic fuzzing, ask-bar diffs, done-checks, team rule-pack import, multi-human presence and a review handoff.

The first thirty seconds: press `Ctrl+Shift+Enter` to open a session, put the cursor on an empty line inside `applyDiscount()`, and accept the grey step with `Tab`. The TUTORIAL section in the Explorer has a three-step guided project.

Suggestions and intent reading are scripted in this preview: there are no model calls and no background writes.

## Development Environment

Tridot is intended to be developed as a **VS Code extension** with a dedicated window that makes the process easier to manage.

This style needs its own structure and special tools that simplify the workflow. These tools should be lightweight, explicit, and reliable.

### Results View

A dedicated tab shows the completed methods and marks the result of each one in **green** or **red**.

### Runtime

A powerful and very fast runtime runs the code alongside development. It can execute each method with mocks, in complete isolation.

### Tracking

A tracking system makes it possible to follow the development process.

#### Project Status

The idea and nature of Tridot are still under research and development (R&D) and may change in the future.

## The implementation in this repo

The prototype files above are the idea. Next to them is a working TypeScript implementation:

- `packages/core` — the three dots, evidence, session budget and presence gate, skills S1–S7, rule packs, goals, trail, and the durable session brief (goals, rules, constraints, checks, scope, revision history) with its safe merge.
- `packages/provider` — one OpenAI-compatible client (any custom base URL): streaming, tool calls, retries, capability probe, tier routing, cost meter.
- `packages/context` — symbol chunks, import graph, BM25 + local vector hybrid retrieval, budgeted context packs.
- `packages/verify` — vm sandbox, mock registry, contract checks, mutation runner, seeded fuzzer.
- `packages/agent` — the proposal-only loop: reads and proposes, never writes; repairs are capped; a dot goes green only with cited evidence. Also the session compiler S7: a description plus the project profile become a strict JSON brief, with a deterministic English/Persian reader as the floor when no model answers.
- `apps/extension` — the VS Code extension: activation, status bar, commands, `.tridot/` state, SecretStorage key, presence tracking, and one webview with session, results, goals, rules, trail and settings surfaces.

### The session brief

A session is not a scratch pad. When it starts, the developer describes the project in their own words and Tridot composes a brief: goals with witnesses, rules, project-wide constraints, the check commands that count as proof, and the folders in scope. The brief lives in `.tridot/state.json` for the life of the repository, survives closing the session, and is shown beside the session.

It is revised the same way it is created. A description mid-project ("add a rule: never log access tokens") produces a preview; additions apply, changes and removals of what was already agreed wait for an explicit yes, and Tridot's pinned rules — propose only, evidence, witness, smallest edit, no secrets, read first — can never be removed or reworded by a description. Every accepted revision is undoable and leaves a readable entry in the story.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build      # bundles apps/extension into dist/extension.js
```

To run it, open `apps/extension` in VS Code and press F5. Set `tridot.provider.baseUrl` and `tridot.provider.model` for your gateway, run **Tridot: Set API Key**, then **Tridot: Open Panel**. The Correctness dot needs `tridot.checks.correctness` and the Goal dot needs `tridot.checks.witness`; without them those dots stay red on purpose.

Not verified: loading the extension in a real VS Code window — the activation tests use a mocked `vscode` module.
