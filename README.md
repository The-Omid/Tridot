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
