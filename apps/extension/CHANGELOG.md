# Changelog

## 0.2.0

- **Session skill.** Describe a project in English or Persian and Tridot builds a durable session brief: goals with witnesses, rules, project-wide constraints, check commands and scope. The offline reading works with no model key; a configured provider reads the description with the model and falls back cleanly when it cannot.
- **Conversational updates.** `Tridot: Update Session from a Description` revises the brief mid-project. Existing rules keep their wording; changes and removals are kept for an explicit yes; the pinned Tridot rules (propose-only, evidence, witness, smallest edit, no secrets, read first) can never be removed.
- **Reviewable preview.** Every description is previewed before it is applied, with the steps the session skill ran, what will be applied, what needs your confirmation and what was blocked.
- **Revision history and undo.** Each accepted change bumps the brief revision, keeps a readable story entry and a snapshot; `Tridot: Undo Last Session Change` restores the previous revision.
- **The brief outlives the session.** Goals, rules and history are persisted in `.tridot/state.json` and read back on activation; opening a session only records that the story continues.
- **Storage schema 2** with automatic reading of version 1 state files.
- New tests: 37 across core, agent and the extension for extraction, merge protection, the model fallback and the end-to-end compose/apply/update/undo flow.

## 0.1.0

- First working build: three dots, ghost steps, rule packs, goals, trail, inline suggestions, project profile detection and the settings page.
