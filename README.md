<div align="center">

# @devcxl/opencode-memory

[![npm version](https://img.shields.io/npm/v/@devcxl/opencode-memory)](https://www.npmjs.com/package/@devcxl/opencode-memory)
[![npm downloads](https://img.shields.io/npm/dm/@devcxl/opencode-memory)](https://www.npmjs.com/package/@devcxl/opencode-memory)
[![license](https://img.shields.io/npm/l/@devcxl/opencode-memory)](./LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/devcxl/opencode-memory/ci.yml?branch=main)](https://github.com/devcxl/opencode-memory/actions)

[English](./README.md) | [中文](./README.zh.md)

Local-only, Markdown-based memory plugin for OpenCode. Silent background observer with a compact live-fact table.

</div>

## Which version do I need?

Three lines are involved: the V1 maintenance line, the historical 2.x line and the current 3.x
target line. Pick by **OpenCode** version and by what is actually published on npm:

| Your OpenCode                       | Install                                                          | Config key | npm status / line                                                     |
| ----------------------------------- | ---------------------------------------------------------------- | ---------- | --------------------------------------------------------------------- |
| V1                                  | `plugin: ["@devcxl/opencode-memory"]` or pin `@1.2.1`            | `plugin`   | `latest` → `1.2.1` (V1 maintenance line)                              |
| V2 (≥ 2.3.x)                        | `plugins: ["@devcxl/opencode-memory@v3"]` or pin `@3.0.0`        | `plugins`  | `v3` → 3.0.x (target line; not published yet, no `v3` tag today)      |
| V2 (≥ 2.3.x), old 2.x architecture  | `plugins: ["@devcxl/opencode-memory@2.0.0-rc.1"]` (exact only)   | `plugins`  | historical: only `2.0.0-rc.1` shipped; no `2.0.0` stable, **no `v2` tag** |

Current npm dist-tags (2026-12-22): `latest=1.2.1`, `rc=2.0.0-rc.1`; there is no `v2` and no `v3`.

- `latest` stays on the V1 line on purpose: V1 users are auto-updated from `latest`, and a
  V2-only package would not load in V1.
- **2.x is historical**: the previous vector/daily architecture only shipped the prerelease
  `2.0.0-rc.1` (currently the `rc` pointer). Its stable release never shipped and was superseded
  by 3.x; do not install `@v2`, that dist-tag does not exist.
- **3.x is the current target line**: `3.0.0-rc.1` is on `main` but not yet published to npm.
  Once published, 3.x prereleases go to `rc` (moving the `rc` pointer away from `2.0.0-rc.1`)
  and stable releases go to `v3`. Until then `@v3` cannot be resolved and `@rc` still installs
  `2.0.0-rc.1`; try unreleased 3.x only from a local build/tarball.

- Requires **OpenCode 2.3.x** (runtime dependency `@opencode/plugin@^2.3.2`).
- Runtime dependencies are only `@opencode/plugin` and `zod` — no ONNX, no vector database.
- **Linux is verified; macOS and Windows are unverified.**
- **Local mode only.** There is no remote provider, Worker, web console or shared package
  in this repository.
- Migrating from V1, downgrading, or troubleshooting: see [docs/migration-v2.md](./docs/migration-v2.md).

### Remote memory

The remote memory service (Cloudflare Worker + web console) and its client now live in
[`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory). A config that still
sets `mode: "remote"` (or passes a `remote` block) fails with a migration error instead of
silently falling back to local files.

## Installation

Add to your OpenCode V2 configuration at `~/.config/opencode/opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@devcxl/opencode-memory@v3"],
}
```

> Note: `3.0.0-rc.1` is not published to npm yet. Once it is, install with `@rc` (which then
> points at `3.0.0-rc.1`) or pin `@3.0.0-rc.1`; `@v3` becomes available after the stable
> `3.0.0` release. Until then `@rc` still points at the historical `2.0.0-rc.1`.

Pin an exact version when you want reproducible installs:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@devcxl/opencode-memory@3.0.0"],
}
```

On OpenCode V1 the key is `plugin`, and the V1 line is what you want:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@devcxl/opencode-memory"],
}
```

Notes:

- V2 reads `plugins` (plural). A leftover `plugin` key is ignored by V2, so the plugin
  never loads and nothing tells you why.
- `@v3` is a dist-tag, not an exact version: OpenCode checks unpinned npm plugins for
  updates. Pin `@3.0.0` for repeatable installs.
- `opencode plugin list` shows the installed version; `opencode plugin check` looks for
  update candidates (`opencode plugin add @devcxl/opencode-memory@v3` also works).
- Local plugin paths in V2 must point at a directory.

### Options (optional)

Both `limits` and `observer` can be configured through plugin `options`. In the object form
the `package` field is also a package spec: keep `@v3` (or an exact version) in it. Omitting
the version resolves to `latest`, which is the V1 line.

```jsonc
{
  "plugins": [
    {
      "package": "@devcxl/opencode-memory@v3",
      "options": {
        "limits": {
          "globalMaxChars": 2000,
          "globalMaxFacts": 30,
          "projectMaxChars": 3000,
          "projectMaxFacts": 40,
          "alwaysOnMaxChars": 2500,
        },
        "observer": {
          "enabled": true,
          "cooldownMs": 30000,
          "minDigestChars": 120,
          "timeoutMs": 12000,
          // Optional dedicated model:
          // "model": { "providerID": "provider", "id": "model" }
        },
      },
    },
  ],
}
```

| Option                    | Default               | Purpose                                                    |
| ------------------------- | --------------------- | ---------------------------------------------------------- |
| `limits.globalMaxChars`   | `2000`                | Character budget for global `MEMORY.md`                    |
| `limits.globalMaxFacts`   | `30`                  | Max facts in global `MEMORY.md`                            |
| `limits.projectMaxChars`  | `3000`                | Character budget for project `MEMORY.md`                   |
| `limits.projectMaxFacts`  | `40`                  | Max facts in project `MEMORY.md`                           |
| `limits.alwaysOnMaxChars` | `2500`                | Always-on injection budget before overflow recall kicks in |
| `observer.enabled`        | `true`                | Enable background fact extraction                          |
| `observer.cooldownMs`     | `30000`               | Minimum interval between idle observations per session     |
| `observer.minDigestChars` | `120`                 | Minimum new dialogue digest length to call the LLM         |
| `observer.timeoutMs`      | `12000`               | Timeout for one observer generation call                   |
| `observer.model`          | current session model | Optional dedicated model for the observer                  |

`OPM_DEBUG=1` enables debug logging; `OPM_MODE=remote` is rejected with a migration error.

## Memory Files

| File                              | Purpose                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `MEMORY.md`                       | Global live-fact table (cross-project preferences, decisions, pitfalls, facts)                     |
| `projects/<project-id>/MEMORY.md` | Per-project live-fact table                                                                        |
| `.git/`                           | Automatic version history for every background change                                              |
| `USER.md`                         | Legacy read-only profile from older versions; never written, injected only when it fits the budget |

Each `MEMORY.md` is grouped into four fixed sections (`Preferences`, `Decisions`, `Pitfalls`,
`Facts`); every entry has a short stable ID (`g1`…`gN` for global, `p1`…`pN` for project):

```markdown
# Project Memory (devcxl/opencode-memory)

## Preferences

- [p1] Reply in concise Chinese; align on the plan before architecture changes.

## Decisions

- [p2] Plugin stays pure TypeScript with zero heavy dependencies (no ONNX/Vectra).
```

Unstructured content from older `MEMORY.md` files or manual edits is preserved under
`## Notes` instead of being dropped. Blocks marked `origin: external` are ignored. The
project ID is derived from the session location via git; when detection fails, memory falls
back to global.

## Storage Location

- **Linux**: `~/.config/opencode/memory/`
- **macOS**: `~/.config/opencode/memory/` (unverified)
- **Windows**: `%APPDATA%\opencode\memory\` (unverified)

## First Run

There is no setup wizard, `BOOTSTRAP.md`, or `/memory-init` command in 3.x. The plugin
starts silently and creates memory files (and the git repo) lazily on the first write.
To verify it works: ask the model to call the `memory` tool with `list` (expect
`No stored memory facts yet.`), then `remember` one test fact and check that it appears
in the current session and in a new session. Background observer writes only appear in
new sessions, after compaction, or after an explicit tool write. See the
[configuration and usage guide](./docs/usage.md) (Chinese) for a step-by-step first-run
checklist.

## How Memory Works

### Background capture (observer)

- On `experimental.idle`, the plugin asynchronously extracts new conversation turns since the
  last observed message (never blocks the user). Subagent child sessions are skipped.
- New dialogue is summarized into a bounded digest (user text, assistant conclusions,
  tool errors, modified file lists). If the digest is too small and has no error signal, no
  LLM call is made.
- The observer sends existing facts + the digest to a stateless `ctx.experimental.generate.text`
  call and expects strict JSON `{"ops": [...]}` with `add` / `update` / `delete` operations.
  Empty ops means no change.
- Before context compaction, the same extraction runs as a synchronous fallback so history
  about to be dropped is not lost.
- Every accepted fact is normalized to one line (≤200 chars), checked for secrets, deduplicated
  (exact / substring / Jaccard ≥ 0.8), and checked against fact-count and character budgets.
- Writes are atomic, serialized per file, and committed to the memory directory's git repo
  in the background.

### Context injection

- `MEMORY.md` plus the current project's `MEMORY.md` are injected into the system prompt as
  ordered `SystemPart` blocks: a ~230-char static instruction followed by a **per-session
  frozen snapshot** for KV cache stability. Background observer changes do not break the
  current session's cache; they show up in new sessions, after compaction, or after an explicit
  `remember` / `forget`.
- Facts are prioritized by category (`preference` → `decision` → `pitfall` → `fact`), with
  project facts before global ones, and packed within `limits.alwaysOnMaxChars`.
- Facts that do not fit become the overflow pool. For each non-trivial user message, a
  sub-millisecond pure-TypeScript token match recalls up to 3 relevant facts (≤600 chars) and
  appends them to that user message as `<recalled-memory data-only="true">`. Trivial prompts
  and messages that already carry a recall block are skipped.
- Injected blocks are historical reference data only and are explicitly marked `data-only`.

### Tool: memory

An explicit escape hatch; the tool description asks the model to call it **only** when the
user explicitly asks to remember, forget, or view stored memories.

| Action     | Description                     | Parameters                                                                                                                                  |
| ---------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `remember` | Save a concise durable fact     | `text` (required), `scope` (`project` default, or `global`), `category` (`preference` \| `decision` \| `pitfall` \| `fact`, default `fact`) |
| `forget`   | Remove facts by ID or substring | `id` (e.g. `g1` / `p3`) or `query`; `scope` optional                                                                                        |
| `list`     | Show stored facts               | `scope`: `all` (default), `project`, or `global`                                                                                            |

Examples:

```json
{ "action": "remember", "text": "Use PostgreSQL for all projects", "scope": "global" }
{ "action": "remember", "text": "API port is 5432", "scope": "project" }
{ "action": "forget", "id": "p3" }
{ "action": "list" }
```

## Safety

- Every write is checked against common secret patterns (private keys, GitHub tokens, `sk-*`
  keys, AWS/Google/Slack tokens, Bearer tokens, database URLs with passwords) and rejected
  before reaching Markdown or git history.
- Project IDs are validated to prevent path traversal; git commits only stage the changed
  files inside the repository.
- Observer calls, background git commits, and queue jobs fail isolated and never affect the
  host session.

## Repository Structure

This repository is a pnpm monorepo with a single package: the npm-published plugin.

```
opencode-memory/
├── apps/
│   └── plugin/         # @devcxl/opencode-memory  (this README)
├── docs/
│   ├── architecture.md # v3 architecture overview
│   ├── usage.md        # Configuration & usage guide (Chinese)
│   ├── migration-v2.md # V1 → V2 upgrade, downgrade, troubleshooting
│   ├── adr/            # Architecture decision records
│   └── dev/            # Architecture flow, release notes, rollback runbook, RC checklist
└── package.json        # workspace root (private)
```

## Documentation

- [Configuration & usage guide (Chinese)](./docs/usage.md)
- [Architecture overview (v3)](./docs/architecture.md)
- [Architecture flow (local-only)](./docs/dev/architecture-flow.md)
- [Migration guide: V1 → V2](./docs/migration-v2.md)
- [RC acceptance checklist (release gate)](./docs/dev/release-checklist.md)
- [ADR: OpenCode V2-only 2.0.0](./docs/adr/2026-11-15-opencode-v2-only.md)

## License

MIT
