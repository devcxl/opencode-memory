# 发布说明模板（3.0.0-rc.2 / 3.0.0 / 1.2.1 / 2.0.0-rc.1 / 2.0.0）

> 当前版本线：3.x（静默观察者架构）| 更新日期: 2026-12-29
> 1.2.1 与 2.0.x 模板保留为历史存档；2.x 稳定版 `2.0.0` 未发布，npm 上不存在 2.x 稳定版 dist-tag（`v2` 不是合法 npm dist-tag，规则使用 `v2-stable`）。

> 适用范围: `@devcxl/opencode-memory` | 更新日期: 2026-12-22

模板对应 V1 文档补丁、V2 RC、V2 稳定版（历史）以及 3.x RC 与 3.x 稳定版。模板正文用英文（npm 包页面与 GitHub Release
的主要读者），操作说明用中文。模板放在 `~~~` 围栏里，方便整段复制，不会被内部的代码块打断。

## 0. 使用规则（先读）

### 版本 → dist-tag

| 版本形态              | dist-tag | 模板         | 说明                                                          |
| --------------------- | -------- | ------------ | ------------------------------------------------------------- |
| `1.2.x`               | `latest` | `1.2.1`      | V1 线，永久占据 `latest`                                      |
| `2.0.0-rc.N`          | `rc`     | `2.0.0-rc.1` | 历史存档；`2.0.0` 稳定版未发布，npm 上没有 `v2` tag           |
| `2.0.x`（含 2.0.0）   | `v2-stable` | `2.0.0`   | 历史存档；该稳定版已由 3.x 线取代，未发布（`v2` 不是合法 npm dist-tag） |
| `3.0.0-rc.N` / 3.x 预发布 | `rc`     | `3.0.0-rc.2` | 当前预发布线；`rc` 同一时间只承接一个预发布版本               |
| `3.0.x`（含 3.0.0）   | `v3-stable`     | `3.0.0`      | 当前稳定线；`latest` 不动                                     |

npm CLI 与 registry 都拒绝把合法 SemVer range（如 `v2`、`v3`）当作 dist-tag，因此稳定版 tag 使用 `v2-stable` / `v3-stable`。
dist-tag 由 `apps/plugin/src/release/distTag.ts` 推导，workflow 不重复实现规则。当前 registry 状态
（发布 3.0.0 前）：`latest=1.2.1`、`rc=3.0.0-rc.2`，无 `v3-stable`、无 `v2`。发布 `3.0.0` 会推到 `v3-stable`
（`v3-stable=3.0.0`），`rc` 仍指向预发布 `3.0.0-rc.2`，`latest` 保持 `1.2.1`。

### 硬性约束

- 3.x 稳定版说明**必须**写 `plugins: ["@devcxl/opencode-memory@v3-stable"]`，并注明 `latest` 仍是 V1（`1.2.1`）。
- **禁止**出现"`latest` 就是 V2/V3"、"`latest` 已升级到 2.x/3.x"、"直接 `npm i @devcxl/opencode-memory`
  即可获得 2.x/3.x"这类表述。`latest` 永远指 V1 线。
- **禁止**建议用户安装 `@v2`：npm 上不存在 `v2` dist-tag，`2.0.0` 稳定版未发布；2.x 只作为历史线说明，
  唯一已发布版本是 `2.0.0-rc.1`（精确版本可装，但在 `3.0.0-rc.2` 发布后不再由 `rc` 指向）。
- 3.x RC 版本必须是精确版本或 `@rc`（发布后 `@rc` 指向本轮 3.x RC），不能写 `@v3-stable`。
- 3.x 发布说明**必须**包含观察者隐私披露：后台观察者会把对话摘要与本轮对话摘要发给模型 provider。
- 只写已发布事实，不写未来承诺（例如"下个版本支持 macOS"）。

### 发布路径差异

| 版本          | 发布方式                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------- |
| `1.2.1`       | 在 `v1` 分支的 `Publish V1` workflow 里 `workflow_dispatch`，输入 `tag=v1.2.1`；发布到 npm `latest` |
| `2.0.0-rc.1`  | 历史：tag `v2.0.0-rc.1`，推到 `rc`（现已不再由 `rc` 指向）                                          |
| `2.0.0`       | 历史：未发布（稳定版已切换到 3.x 线）                                                               |
| `3.0.0-rc.2`  | 走正常 Release 流程（tag `v3.0.0-rc.2`），自动推到 `rc`                                             |
| `3.0.0`       | 走正常 Release 流程（tag `v3.0.0`），自动推到 `v3-stable`                                                  |

发布后统一校验：

```bash
npm view @devcxl/opencode-memory dist-tags --json
# 3.0.0 发布后期望：latest=1.2.1；v3-stable=3.0.0；rc=3.0.0-rc.2（预发布）；无 v2
bun apps/plugin/src/release/verifyDistTagsCli.ts 3.0.0 v3-stable <dist-tags.json>
```

---

## 1. 模板：`1.2.1`（V1 docs-only patch）

发布对象：`latest`。代码零改动，只更新 README / package description / version。
GitHub Release 名称：`v1.2.1`，**不要**勾选 prerelease。

```md
## Legacy V1 docs patch (no code changes)

`1.2.1` updates documentation only. There are no code, dependency or behavior changes for
OpenCode V1 users — keep using this package exactly as before.

### Who should use this

- **OpenCode V1**: `plugin: ["@devcxl/opencode-memory"]` (this release, `latest`).
  Pin it with `@1.2.1` for reproducible installs.
- **OpenCode V2 (>= 2.3.x)**: do **not** install `latest`. Use
  `plugins: ["@devcxl/opencode-memory@v2"]` or an exact `2.x` version.
- **Remote memory users**: the remote service moved to
  [`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory). This package is
  local-only.

### What changed

- README and package description now explain the V1/V2 split and the `plugin` -> `plugins`
  config key change.
- Package version bumped to `1.2.1` so the npm landing page can point V2 users at `@v2`.

### Support

The 1.2.x line receives security and data-loss fixes only. No new features.

Migration guide: https://github.com/devcxl/opencode-memory/blob/main/docs/migration-v2.md
```

---

## 2. 模板：`2.0.0-rc.1`

发布对象：`rc`。GitHub Release 名称：`v2.0.0-rc.1`，**必须**勾选 prerelease，
避免 RC 成为 GitHub "Latest" 发布。

````md
## OpenCode V2 local-only — release candidate

First V2 release of the local-only memory plugin. Pre-release: expect fixes before stable,
and pin the exact version.

### Install

```jsonc
{
  "plugins": ["@devcxl/opencode-memory@2.0.0-rc.1"], // or @rc
}
```

`latest` still points at the V1 line. Do not install `latest` on OpenCode V2.

### Requirements

- OpenCode **2.3.x** (plugin depends on `@opencode/plugin@^2.3.0`)
- Linux is verified. **macOS and Windows are unverified.**
- Optional dependencies `vectra` and `@huggingface/transformers` must be installed
  (semantic `search` needs them; do not use `--omit=optional`).

### Breaking changes

- **Local-only.** Remote mode, the Cloudflare Worker, the web console and the shared
  package are removed from this repository. Remote memory now lives in
  [`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory); a config with
  `mode: "remote"` throws a migration error and does not fall back to local.
- Config key `plugin` -> `plugins`; package spec must be `@v2` or an exact version.
- `/memory-init` stays registered; running it when memory is ready is a no-op.
- The V1 `session.idle` TUI toast is replaced by a `Memory Reminder` section in the next
  model request's system context.
- Project scope follows the **session location** (was: process cwd).
- Memory context is rebuilt from disk before **every** model request.

### Known limitations

- No context cache: long sessions re-read memory files each turn.
- macOS / Windows unverified.
- OpenCode 2.0.x-2.2.x unsupported.

### Upgrade, downgrade, rollback

- Upgrading from V1: keep `~/.config/opencode/memory/` in place and rename the config key.
- Rollback inside V2: pin a previous `2.x` / RC build and restart.
- **1.2.x cannot run on OpenCode V2.** Returning to the V1 line requires downgrading
  OpenCode to V1 as well.

Migration guide and troubleshooting:
https://github.com/devcxl/opencode-memory/blob/main/docs/migration-v2.md
````

---

## 3. 模板：`2.0.0`（stable）

发布对象：`v2`。GitHub Release 名称：`v2.0.0`，不勾 prerelease。
发布前提：RC 观察窗口（7 天）结束、无未关闭 S1/S2、[RC 验收清单](./release-checklist.md) 全部阻塞项通过。

````md
## OpenCode V2 local-only stable

`2.0.0` is the first stable release of the V2-only, local-only memory plugin.

### Install

```jsonc
{
  "plugins": ["@devcxl/opencode-memory@v2"], // or an exact 2.x version
}
```

**`latest` remains the V1 line (`1.2.x`).** It does not point at V2 and never will during
this release line — OpenCode V1 users are auto-updated from `latest`, and a V2-only package
would not load there. Use `@v2` for the stable V2 line, or pin an exact version.

### Requirements

- OpenCode **2.3.x**
- Linux verified; macOS and Windows unverified
- Keep optional dependencies (`vectra`, `@huggingface/transformers`) installed —
  `--omit=optional` breaks semantic search

### Highlights

- Runs on the OpenCode V2 plugin API (`plugins` config, `@opencode/plugin`).
- Local markdown memory: `MEMORY.md`, `IDENTITY.md`, `USER.md`, daily logs, per-project
  memories.
- `memory` tool actions: read / write / edit / delete / search / list.
- Memory context injected before every model request; `/memory-init` always available for
  recovery.

### Breaking changes

Same as `2.0.0-rc.1`:

- Local-only. Remote mode, Worker, web console and shared package removed; remote memory
  moved to [`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory).
  `mode: "remote"` now throws a migration error.
- Config key `plugin` -> `plugins`.
- `/memory-init` stays registered (no-op once memory is ready).
- TUI toast replaced by a system-context `Memory Reminder`.
- Project scope follows the session location.
- Context rebuilt before every model request.

### Known limitations

- No context cache.
- macOS / Windows unverified.
- OpenCode 2.0.x-2.2.x unsupported.

### Upgrade / downgrade

- From V1: back up `~/.config/opencode/memory/`, upgrade OpenCode to 2.3.x, rename `plugin`
  to `plugins`, install `@v2`.
- Within V2: pin the previous `2.x` version and restart.
- Back to V1: 1.2.x does not run on OpenCode V2 — downgrade OpenCode to V1 as well.

Migration guide: https://github.com/devcxl/opencode-memory/blob/main/docs/migration-v2.md
Rollback runbook: https://github.com/devcxl/opencode-memory/blob/main/docs/dev/rollback-runbook.md

### Release validation

- RC observation window: 7 days, no open S1/S2.
- Verified on Linux + OpenCode 2.3.x: packed tarball install, published `@v2` install,
  migration from V1, multi-project isolation, failure paths.
- External V2 feedback: <!-- 有反馈时写"Received N reports, summary…"；没有则写 "No external V2 feedback was received before promotion." -->
````

---

## 4. 模板：`3.0.0-rc.2`（v3 静默观察者 RC）

发布对象：`rc`（按 `distTag.ts`：`3.x` 预发布 → `rc`）。GitHub Release 名称：`v3.0.0-rc.2`，**必须**勾选 prerelease。
发布前提：CI 通过；[3.x RC 验收清单](./release-checklist.md) 自动化门禁与安装 smoke 全部阻塞项通过。

````md
## OpenCode V2 silent observer memory — release candidate

First 3.x release of the local-only memory plugin. Pre-release: behavior may still change
before `3.0.0`; pin the exact version for reproducible installs.

### Install

```jsonc
{
  "plugins": ["@devcxl/opencode-memory@3.0.0-rc.2"], // or @rc (points here after this release)
}
```

`latest` still points at the V1 line (`1.2.1`). Do not install `latest` on OpenCode V2.
The `v3-stable` dist-tag is reserved for the stable `3.0.x` release and is not published yet.

### Requirements

- OpenCode **2.3.x** (runtime dependency `@opencode/plugin@^2.3.2`)
- Linux is verified. **macOS and Windows are unverified.**
- Runtime dependencies are only `@opencode/plugin` and `zod`; no ONNX, no vector database,
  no optional vector dependencies.

### What changed in 3.x

- **Silent background observer.** On `experimental.idle` (and as a fallback before context
  compaction) the plugin sends a bounded digest of recent conversation plus the current
  stored facts to your model provider through the host and applies `add` / `update` /
  `delete` / no-op operations to a live-fact table.
- **Live-fact `MEMORY.md`.** Facts are grouped into `Preferences`, `Decisions`, `Pitfalls`,
  `Facts`, with stable short IDs (`g1…` global, `p1…` project) and no timestamp noise.
  Writes remain atomic, secret-filtered, deduplicated and committed to git in the background.
- **Minimal `memory` tool.** Only `remember` / `forget` / `list`, called when you explicitly
  ask the model to remember, forget or show memories.
- **Frozen injection + micro-recall.** A ~230-char static instruction plus a per-session
  frozen snapshot of facts (default budget 2,500 chars) for KV-cache stability; facts that
  overflow are recalled on demand (up to 3 facts, ≤600 chars) from the latest non-trivial
  user message.
- **Removed heavy stack and commands.** No `vectra` / `@huggingface/transformers` / ONNX;
  `/memory-init`, `/memory-consolidate`, `BOOTSTRAP.md`, `IDENTITY.md` injection and daily
  logs are gone.
- **Legacy data.** Unstructured old `MEMORY.md` content is preserved under `## Notes`;
  legacy `USER.md` stays readable when budget allows. `IDENTITY.md` and `daily/` files stay
  on disk but are no longer read or searched.

### Privacy and cost

The background observer calls `ctx.experimental.generate.text` on **your configured model
provider** with a bounded summary (up to 6,000 chars) of recent conversation — user text,
assistant conclusions, summarized tool errors and modified file paths — plus the currently
stored facts. That request is sent to and billed by your model provider according to your
configuration. Disable it with `"observer": false`, or set `"observer.model"` to choose a
cheaper/local model. Stored memory stays in `~/.config/opencode/memory/`; the plugin makes
no other network requests. `OPM_DEBUG=1` logs skip reasons and counts, not dialogue or facts.

### Known limitations

- Background observer writes only appear in new sessions, after compaction, or after an
  explicit `remember` / `forget`; the current session keeps its frozen snapshot.
- `daily/` and `IDENTITY.md` are not migrated automatically.
- macOS / Windows unverified.
- OpenCode 2.0.x-2.2.x unsupported.
- No `v2` dist-tag exists; the 2.x line is historical, and `rc` now points at this 3.x RC.

### Upgrade, downgrade, rollback

- From 2.x: back up `~/.config/opencode/memory/`; pin `@3.0.0-rc.2` (or `@rc`). Old
  unstructured `MEMORY.md` content lands in `## Notes`.
- Roll back to 2.x: pin `@devcxl/opencode-memory@2.0.0-rc.1` (still on npm, no longer the
  `rc` pointer) and restart.
- Returning to V1 (`1.2.x`) requires downgrading OpenCode to V1 as well.

Usage guide: https://github.com/devcxl/opencode-memory/blob/main/docs/usage.md
Rollback runbook: https://github.com/devcxl/opencode-memory/blob/main/docs/dev/rollback-runbook.md
````

---

## 5. 模板：`3.0.0`（v3 稳定版）

发布对象：`v3-stable`。GitHub Release 名称：`v3.0.0`，不勾 prerelease。
发布前提：RC 观察窗口（7 天）结束、无未关闭 S1/S2、[3.x RC 验收清单](./release-checklist.md) 全部阻塞项通过。

````md
## OpenCode V2 silent observer memory — stable

`3.0.0` is the first stable release of the 3.x silent observer memory plugin.

### Install

```jsonc
{
  "plugins": ["@devcxl/opencode-memory@v3-stable"], // or pin an exact 3.0.x version
}
```

**`latest` remains the V1 line (`1.2.1`).** It does not point at 3.x and never will during
this release line. Use `@v3-stable` for the stable 3.x line, or pin an exact version.
The `rc` dist-tag keeps pointing at the current 3.x pre-release (if any); no 2.x stable
dist-tag exists (`v2` is not a valid npm dist-tag) because the 2.x line is historical and never
received a stable release.

### Requirements

- OpenCode **2.3.x**
- Linux verified; macOS and Windows unverified
- Runtime dependencies: only `@opencode/plugin` and `zod` (no ONNX / vector database)

### Highlights

- Silent background observer on `experimental.idle` with a pre-compaction fallback, per-session
  cooldown and cursor, subagent skipping, and secret-filtered atomic live-fact updates.
- Live-fact `MEMORY.md` per global scope and per project, with short stable IDs and automatic
  git history; legacy unstructured memory kept under `## Notes`.
- Minimal `memory` tool: `remember` / `forget` / `list`.
- Frozen per-session system-prompt injection for KV-cache stability, with overflow micro-recall.

### Breaking changes

Same as `3.0.0-rc.2`:

- Zero heavy dependencies: `@huggingface/transformers`, `vectra` and ONNX are removed.
- `/memory-init`, `/memory-consolidate`, `BOOTSTRAP.md`, `IDENTITY.md` injection and daily
  log search are removed.
- `memory` tool actions reduced to `remember` / `forget` / `list`.
- `MEMORY.md` becomes a structured live-fact table (`Preferences` / `Decisions` / `Pitfalls` /
  `Facts`); unstructured old content is preserved under `## Notes`.
- Local-only boundary unchanged: `mode: "remote"` throws a migration error pointing to
  [`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory).

### Privacy and cost

The background observer sends a bounded digest (up to 6,000 chars) of recent conversation —
user text, assistant conclusions, summarized tool errors, modified file paths — plus the
current stored facts to **your configured model provider** via `ctx.experimental.generate.text`.
That call is billed and transmitted according to your provider configuration. Set
`"observer": false` to disable automatic extraction, or configure `"observer.model"` to choose
a different model. Stored memory remains local under `~/.config/opencode/memory/`.

### Known limitations

- Observer writes appear only in new sessions, after compaction, or after explicit tool writes.
- `daily/` and `IDENTITY.md` are preserved on disk but not migrated automatically.
- macOS / Windows unverified.
- OpenCode 2.0.x-2.2.x unsupported.

### Upgrade / downgrade

- From 2.x: back up `~/.config/opencode/memory/`, install `@v3-stable` (or exact `3.0.0`).
- Within 3.x: pin the previous `3.x` version and restart.
- Back to 2.x: pin `@devcxl/opencode-memory@2.0.0-rc.1` (there is no 2.x stable dist-tag or `2.0.0` stable).
- Back to V1: 1.2.x does not run on OpenCode V2 — downgrade OpenCode to V1 as well.

Usage guide: https://github.com/devcxl/opencode-memory/blob/main/docs/usage.md
Rollback runbook: https://github.com/devcxl/opencode-memory/blob/main/docs/dev/rollback-runbook.md

### Release validation

- RC observation window: 7 days, no open S1/S2.
- Verified on Linux + OpenCode 2.3.x: packed tarball install, published `@v3-stable` install,
  upgrade from 1.2.1 / 2.0.0-rc.1, multi-project isolation, observer/privacy controls,
  failure paths.
- External feedback: No external 3.x feedback was received before promotion.
````

---

## 6. 发布前自检

改完说明后逐条确认：

```bash
# 1. 没有把 latest 说成 V2/V3
rg -n "latest.*(V2|V3|2\.0|3\.0)|(V2|V3|2\.0|3\.0).*latest" README.md README.zh.md docs

# 2. 3.x 稳定版说明用了 @v3-stable，而不是不存在的 @v2
rg -n "opencode-memory@v3-stable" docs/dev/release-notes-templates.md

# 3. 版本与 tag 一致（workflow 也会校验）
node -p "require('./apps/plugin/package.json').version"

# 4. 发布后 dist-tag 校验
npm view @devcxl/opencode-memory dist-tags --json
```

- [ ] 版本号、GitHub Release tag、npm 包版本三者一致
- [ ] RC 勾选 prerelease；稳定版未勾选
- [ ] 3.x 稳定版说明写 `@v3-stable`，且明确"`latest` 仍是 V1"；不引导用户安装不存在的 `@v2`
- [ ] 3.x 发布说明包含观察者把对话摘要发送给模型 provider 的隐私与计费披露
- [ ] 远程用户被指向 `@devcxl/cabbage-memory`
- [ ] macOS / Windows 未验证的披露保留
- [ ] 使用指南与回滚 runbook 链接可打开
