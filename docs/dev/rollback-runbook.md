# 回滚 Runbook（3.x / 2.0.x）

> **当前版本线：3.x** | 更新日期: 2026-12-29
> 2.0.x 条目保留在本文档后半部分作为历史存档；2.0.0 稳定版未发布，npm 上没有 2.x 稳定版 dist-tag（`v2` 不是合法 npm dist-tag，规则使用 `v2-stable`）。

---

# 3.x 线（3.0.0 / 3.0.x）

**适用**：`@devcxl/opencode-memory` 3.x 静默观察者架构（local-only，零重依赖）。
配套文档：[3.x RC 验收清单](./release-checklist.md) · [使用指南](../usage.md) · [架构全景](../architecture.md) · [发布说明模板](./release-notes-templates.md)

**dist-tag 规则**（唯一实现 `apps/plugin/src/release/distTag.ts`）：

| 版本形态            | dist-tag | 说明                                                               |
| ------------------- | -------- | ------------------------------------------------------------------ |
| `1.x`               | `latest` | 永久固定 V1（当前 `1.2.1`），回滚绝不触碰                          |
| `2.x` 预发布/稳定   | `rc` / `v2-stable` | 历史线：仅 `2.0.0-rc.1` 存在过；稳定版未发布，`v2-stable` 不存在 |
| `3.x` 预发布        | `rc`     | 当前预发布线，同一时间只承接一个预发布版本                          |
| `3.x` 稳定版        | `v3-stable`     | 当前稳定线                                                        |

**当前 npm 状态（发布 3.0.0 前）**：`latest=1.2.1`、`rc=3.0.0-rc.2`，无 `v3-stable`、`v2`。
发布 `3.0.0` 后：`latest=1.2.1`、`v3-stable=3.0.0`、`rc` 仍指向 `3.0.0-rc.2`（预发布线保留）。

**核心不变式**：`latest` 永远是 V1（`1.2.1`）；回滚只动 `v3-stable` / `rc`；坏版本只 deprecate，
**绝不 unpublish**；修复用新 patch 版本（`3.0.1` 或新 RC），**绝不复用已发布版本号**；
**不动用户本地记忆数据**。

## 3.x-1. 严重级别与触发

| 级别 | 触发条件                                                                                                   | 响应                                                                                         | 时限                         |
| ---- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| S1   | 数据丢失/损坏（含旧 `MEMORY.md` 内容被静默丢弃、记忆文件被覆盖）；插件完全无法加载；核心 `memory` 动作不可用且无 workaround；安全或隐私漏洞（如 `observer:false` 仍发送对话、密钥落盘、意外泄露对话摘要） | 立即回退 `v3-stable`（或移除 `v3-stable`/回退 `rc`）+ `npm deprecate` 坏版本 + 置顶 incident issue          | 24h 内 workaround 或 3.0.1   |
| S2   | 某个核心动作在部分环境失效，但存在 workaround（例如观察者超时/不触发但显式工具可用）                         | 不动 tag；7 天内发 3.0.1；扩散或 7 天未修则升级为 S1                                          | 7 天                         |
| S3   | 文档、提示、非核心日志/UI 问题                                                                              | 不回滚；随下一次 patch 修                                                                    | 下次发布                     |

- **单一可复现的 S1 报告即可触发**，不需要等到"大量用户"。
- 观察者相关问题先区分：显式工具仍可用且数据未丢，可先定 S2；涉及隐私外发/密钥落盘/数据丢失定 S1。
- 所有动作写入 incident issue，不依赖私聊。

## 3.x-2. 触发 → 动作 → 负责人 → 验证

| 步骤 | 动作                                                         | 负责人 | 验证                                                |
| ---- | ------------------------------------------------------------ | ------ | --------------------------------------------------- |
| 1    | 复现并定级（S1/S2/S3）                                       | 维护者 | incident issue 记录复现命令与输出                   |
| 2    | 冻结新发布（暂停 Release / tag）                             | 维护者 | 无进行中的 draft release                            |
| 3    | 开并置顶 incident issue                                      | 维护者 | issue 含影响范围、workaround、目标修复版本          |
| 4    | 回退 `v3-stable`（或移除 `v3-stable`／回退 `rc`）                          | 维护者 | `npm view ... dist-tags` 指向预期版本                |
| 5    | `npm deprecate` 坏版本                                       | 维护者 | `npm view @devcxl/opencode-memory@<bad> deprecated` |
| 6    | 更新 GitHub Release 说明（顶部加 Do not use）                | 维护者 | Release 页面出现警告与 workaround                   |
| 7    | 更新 README / usage / runbook 中的已知问题                   | 维护者 | 文档与 issue 描述一致                               |
| 8    | 发布修复 patch（3.0.1 到 `v3-stable`，或 `3.x-rc.N` 到 `rc`），回指目标 tag | 维护者 | 新版本可安装、`dist-tags` 正确                      |
| 9    | 关闭 incident，记录根因与防再发措施                           | 维护者 | issue 有"根因 / 检测 / 防再发"三段                  |

## 3.x-3. npm 侧动作（按顺序执行）

### 3.x-3.1 稳定版 `v3-stable` 有上一个可用版本（3.0.1 之后最常见）

```bash
npm dist-tag add @devcxl/opencode-memory@<last-good-3x-stable> v3-stable
npm deprecate "@devcxl/opencode-memory@<bad-version>" \
  "Do not use; see <incident issue URL>. Pin <last-good-3x-stable> or wait for <next-version>."
npm view @devcxl/opencode-memory dist-tags --json
npm view "@devcxl/opencode-memory@<bad-version>" deprecated
```

### 3.x-3.2 没有上一个可用稳定版（`3.0.0` 是首个 3.x 稳定版）

```bash
npm dist-tag rm @devcxl/opencode-memory v3-stable
npm deprecate "@devcxl/opencode-memory@3.0.0" \
  "Do not use; see <incident issue URL>. Use a fixed 3.0.1 or a pinned 3.x RC."
npm view @devcxl/opencode-memory dist-tags --json
```

### 3.x-3.3 3.x RC 出问题

```bash
# 有更早可用 3.x RC 时指回；首个 3.x RC 出问题则移除 rc
npm dist-tag add @devcxl/opencode-memory@<last-good-3x-rc> rc
# 或
npm dist-tag rm @devcxl/opencode-memory rc
npm deprecate "@devcxl/opencode-memory@<bad-rc>" "Pre-release withdrawn; see <issue URL>."
```

RC 修复后发 `rc.2`，7 天观察窗口从 `rc.2` 重新计时。`2.0.0-rc.1` 是历史 2.x 架构，不要为了
"回滚 rc" 把 `rc` 自动指回 2.x（除非明确决策整体退回 2.x 并同步更新 README 与发布说明）。

### 3.x-3.4 记忆数据出问题（本地）

3.x 每次写入后自动在 memory 目录 git 提交（只提交插件管理的记忆文件）。回滚数据：

```bash
git -C ~/.config/opencode/memory log --oneline -10
git -C ~/.config/opencode/memory show <commit>
git -C ~/.config/opencode/memory revert <bad-commit>
```

若 memory 目录位于另一个 git 仓库内，插件只 add 记忆文件，按该仓库的 revert 流程处理。
用户 workaround 期间**不要删除** `~/.config/opencode/memory/`。

### 3.x-3.5 绝对不做的事

- **不 `npm unpublish`**（恶意代码/安全事件按 npm 安全流程单独评估并记录）。
- **不动 `latest`**：必须始终等于 `1.2.1`；被切到 2.x/3.x 属 S1，立即恢复。
- **不重发同版本号**：修复一律新版本。
- **不发布/移动 2.x 稳定版 tag**：2.x 稳定版已由 3.x 线取代，`v2`/`v2-stable` 保持不存在。

### 3.x-3.6 发布后校验

```bash
npm view @devcxl/opencode-memory dist-tags --json
# 3.0.0 后：latest=1.2.1；v3-stable=3.0.0；rc=3.0.0-rc.2（预发布）；无 v2/v2-stable
bun apps/plugin/src/release/verifyDistTagsCli.ts <version> <dist-tag> <dist-tags.json>
```

`latest` 若不再是 `1.2.x`，立即按 S1 处理并恢复。

## 3.x-4. 用户侧 workaround

3.x 用户（OpenCode 2.3.x）：

1. 固定上一个可用 3.x 版本：`plugins: ["@devcxl/opencode-memory@<last-good-3x>"]`（RC 阶段可固定
   `@3.0.0-rc.2`）。
2. 若问题来自后台观察者（成本/隐私/异常写入）：保留 3.x 版本，临时配置 `options.observer: false`
   关闭自动提取（显式 `memory` 工具仍可用）；或设 `observer.model` 换模型。
3. 若问题来自写入数据：用 memory 目录的 git 历史 revert；必要时移除插件条目并重启，**保留**
   `~/.config/opencode/memory/`。
4. 不推荐把 2.x 当作回退目标；如确需退回上一代架构，唯一可用精确版本是
   `@devcxl/opencode-memory@2.0.0-rc.1`（无 `v2` tag），且旧 memory 数据需先备份。
5. V1 用户不受影响（继续 `latest` / `1.2.1`）；1.2.x 在 OpenCode V2 中不会加载，不能作为 workaround。

## 3.x-5. 恢复路径（3.0.1 / 3.x-rc.N）

1. 在 `main` 修复并补回归测试（覆盖触发事故的 seam，例如 observer 开关/隐私边界、FactStore 原子写入）。
2. 同步 bump 根 `package.json` 与 `apps/plugin/package.json`：稳定修复用 `3.0.1`，RC 修复用下一个
   `3.x-rc.N`。
3. 走正常 Release 流程创建 tag（`v3.0.1` → `v3-stable`，`v3.x-rc.N` → `rc`）；dist-tag 由 `distTag.ts` 推导。
4. 发布后按 3.x-3.6 校验。
5. 解除旧版本 deprecate（如适用）：`npm deprecate "@devcxl/opencode-memory@<bad>" ""`。
6. 更新 Release 说明、README/usage 中的已知问题，在 incident issue 记录根因/检测/防再发并关闭。

## 3.x-6. 快速决策表

| 现象                                                   | 级别 | 首动作                                            |
| ------------------------------------------------------ | ---- | ------------------------------------------------- |
| 记忆文件被覆盖/丢失，或旧 `MEMORY.md` 内容被静默丢弃   | S1   | 回退 `v3-stable`/`rc`、deprecate、冻结发布；指导 git revert |
| 插件在 Linux + OpenCode 2.3.x 无法加载                  | S1   | 回退 `v3-stable`（无旧版则移除 `v3-stable`）、deprecate         |
| `remember` / `forget` / `list` 全部不可用               | S1   | 同上                                              |
| `observer:false` 仍发送对话，或密钥/对话摘要泄露        | S1   | 回退 + deprecate + incident + 评估是否必须下线    |
| 观察者超时/不触发，但显式工具可用                       | S2   | 记录 issue，7 天内发 3.0.1；指导 `observer:false` |
| 某条旧 `daily/` 未迁移                                  | S3   | 文档说明，下次 patch 修                           |
| 文档/示例错误                                           | S3   | 下次 patch 修                                     |

---

# 以下为 2.0.x 历史存档

> ⚠️ **历史存档**：以下 Runbook 针对 2.0.x（向量检索/daily 架构）；2.0.0 稳定版未发布，npm 不存在 `v2` tag。
> 3.x 请使用上方条目；文中的 `v2` 动作仅在历史语境下阅读。

> 适用: `@devcxl/opencode-memory` V2 线（历史） | 更新日期: 2026-11-15
> 前置决策: #12（回滚与事故响应）、#13（迁移与发布说明）

**核心不变式**：`latest` 永远指 V1 线（`1.2.1`），回滚只动 `v2` / `rc`；坏版本只 deprecate，
**绝不 unpublish**；修复用新的 patch 版本，**绝不复用已发布的版本号**。

---

## 1. 严重级别与触发

| 级别 | 触发条件                                                                           | 响应                                                             | 时限                       |
| ---- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------- |
| S1   | 数据丢失/损坏；插件完全无法加载；核心 `memory` 能力不可用且无 workaround；安全漏洞 | 立即回退 `v2` tag + `npm deprecate` 坏版本 + 置顶 incident issue | 24h 内 workaround 或 2.0.1 |
| S2   | 某个核心动作在部分环境失效，但存在 workaround                                      | 不动 tag；7 天内发 2.0.1；若扩散或 7 天未修，升级为 S1           | 7 天                       |
| S3   | 文档、提示、非核心日志/UI 问题                                                     | 不回滚；随下一次 patch 修                                        | 下次发布                   |

- **单一可复现的 S1 报告即可触发**，不需要等到"大量用户"。
- 定级以"能否恢复数据 + 能否继续用"为准，而不是报告数量。
- 所有动作写入 incident issue，不依赖私聊。

## 2. 触发 → 动作 → 负责人 → 验证

| 步骤 | 动作                                          | 负责人 | 验证                                                |
| ---- | --------------------------------------------- | ------ | --------------------------------------------------- |
| 1    | 复现并定级（S1/S2/S3）                        | 维护者 | incident issue 记录复现命令与输出                   |
| 2    | 冻结新发布（暂停 Release / tag）              | 维护者 | 无进行中的 draft release                            |
| 3    | 开并置顶 incident issue                       | 维护者 | issue 含影响范围、workaround、目标修复版本          |
| 4    | 回退 `v2`（或移除 `v2`）                      | 维护者 | `npm view ... dist-tags` 中 `v2` 指向预期版本       |
| 5    | `npm deprecate` 坏版本                        | 维护者 | `npm view @devcxl/opencode-memory@<bad> deprecated` |
| 6    | 更新 GitHub Release 说明（顶部加 Do not use） | 维护者 | Release 页面出现警告与 workaround                   |
| 7    | 更新 README / 迁移指南中的已知问题            | 维护者 | 文档与 issue 描述一致                               |
| 8    | 发布修复 patch（2.0.1），回指 `v2`            | 维护者 | 新版本可安装、`dist-tags` 正确                      |
| 9    | 关闭 incident，记录根因与防再发措施           | 维护者 | issue 有"根因 / 检测 / 防再发"三段                  |

---

## 3. npm 侧动作（按顺序执行）

### 3.1 有上一个可用的 V2 版本（2.0.1 之后最常见）

```bash
# 1) 把 v2 指回上一个可用版本
npm dist-tag add @devcxl/opencode-memory@<last-good-v2> v2

# 2) 标记坏版本，不删除
npm deprecate "@devcxl/opencode-memory@<bad-version>" \
  "Do not use; see <incident issue URL>. Pin <last-good-v2> or wait for <next-version>."

# 3) 校验
npm view @devcxl/opencode-memory dist-tags --json
npm view "@devcxl/opencode-memory@<bad-version>" deprecated
```

### 3.2 没有上一个可用的 V2（`2.0.0` 是首个 V2 时）

```bash
# 移除 v2，让用户只能精确 pin（并回退到 RC 或等待修复）
npm dist-tag rm @devcxl/opencode-memory v2

npm deprecate "@devcxl/opencode-memory@2.0.0" \
  "Do not use; see <incident issue URL>. Use @rc or wait for 2.0.1."

npm view @devcxl/opencode-memory dist-tags --json
```

### 3.3 RC 出问题

```bash
# 指回上一个 RC，或直接移除 rc
npm dist-tag add @devcxl/opencode-memory@<last-good-rc> rc
# 或
npm dist-tag rm @devcxl/opencode-memory rc

npm deprecate "@devcxl/opencode-memory@<bad-rc>" "Pre-release withdrawn; see <issue URL>."
```

RC 修复后发 `rc.2`，观察窗口从 `rc.2` 重新计时。

### 3.4 绝对不做的事

- **不 `npm unpublish`**。版本号不可复用，unpublish 会破坏 lockfile 与审计记录。
  唯一例外是恶意代码/安全事件导致必须下线，此时按 npm 安全流程单独评估并记录。
- **不动 `latest`**。`latest` 必须始终等于 V1 线的最新版本（当前 `1.2.1`）。
  任何让它指向 2.x 的操作都是严重事故。
- **不重发同版本号**。修复一律新 patch。

### 3.5 发布后校验（每次 tag 变动后）

```bash
npm view @devcxl/opencode-memory dist-tags --json
# 期望形状：latest = 1.2.x；v2 = 最新可用 2.0.x（回滚期间可能是旧版本或不存在）；rc = 当前预发布或不存在
```

`latest` 若不再是 `1.2.x`，立即按 S1 处理并恢复。

---

## 4. GitHub 侧动作

| 动作                | 做法                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Release 说明加警告  | 编辑对应 Release，顶部插入 `> **Known issue / Do not use** …` 与 workaround、目标修复版本 |
| 让 "Latest" 回到 V1 | 严重时可把 2.0.x Release 勾选为 prerelease（V2 用户仍可装 `@v2`/精确版本）                |
| 事故可见性          | 新建并 pin incident issue，标题带 `S1`/`S2` 与版本号                                      |
| 保留记录            | 不删除 tag 与 Release；版本与 tag 必须可追溯                                              |
| 关闭                | 修复发布并验证后关闭 incident，补根因与防再发措施                                         |

注意：勾选 prerelease 只影响 GitHub 的 "Latest" 展示，**不改变 npm dist-tag**，两者要分别处理。

---

## 5. 用户侧 workaround（写进 Release 说明与 incident issue）

V2 用户（OpenCode 2.3.x）按优先级：

1. 有上一个可用 V2：`plugins: ["@devcxl/opencode-memory@<last-good-v2>"]`
2. 没有可用稳定版：`plugins: ["@devcxl/opencode-memory@2.0.0-rc.1"]`（若 RC 可用）
3. 都不可用：从 `plugins` 中移除本条并重启，**保留** `~/.config/opencode/memory/`，等待修复版本

V1 用户：不受影响，继续 `latest` / `1.2.1`。

**不要**建议用户回退到 1.2.x 来"修复"V2 问题：1.2.x 在 V2 里根本不会加载，会让用户误以为插件坏了；
回到 V1 必须连 OpenCode 一起降级。

数据安全提示：出问题期间不要删除 `~/.config/opencode/memory/`；`root.index` / `daily.index`
是可重建的派生数据，删了也不丢记忆。

---

## 6. 恢复路径（2.0.1）

1. 在 `main` 上修复并补回归测试（覆盖触发事故的 seam）。
2. `apps/plugin/package.json` bump 到 `2.0.1`（根包版本同步）。
3. 走正常 Release 流程创建 tag `v2.0.1`；dist-tag 由 `distTag.ts` 推导为 `v2`。
4. 发布后：

```bash
npm view @devcxl/opencode-memory dist-tags --json   # v2 应为 2.0.1
npm view @devcxl/opencode-memory@2.0.1 version
```

5. 解除旧版本 deprecate（如适用）：

```bash
npm deprecate "@devcxl/opencode-memory@<bad-version>" ""
```

6. 更新 Release 说明、README、迁移指南中的"已知问题"段落。
7. 在 incident issue 记录根因、检测方式、防再发措施，然后关闭。

---

## 7. RC 阶段演练（不碰生产）

RC 验收必须包含降级演练，但**不要求真的回滚生产 `v2`**（此时还没有稳定版）：

1. 用 `@rc` 安装 `2.0.0-rc.1`，确认插件 active、`memory` 工具可用。
2. 配置改成精确 `2.0.0-rc.1`，重启，确认仍可用。
3. 在本地 Verdaccio（或一次性测试包）上演练：`dist-tag add` / `dist-tag rm` / `deprecate` 三步。
4. 确认 V1 用户视角不变：`latest` 仍解析到 `1.2.1`。
5. 记录演练命令与结果，附在 [RC 验收清单](./release-checklist.md) 的 §4.5。

演练只验证"命令与顺序正确"，不验证"npm 生产状态"。

---

## 8. 快速决策表

| 现象                                         | 级别 | 首动作                                    |
| -------------------------------------------- | ---- | ----------------------------------------- |
| 用户记忆文件被覆盖/丢失                      | S1   | 回退 `v2`、deprecate、冻结发布            |
| 插件在任何 V2 环境都不加载                   | S1   | 回退 `v2`（无旧版则移除 `v2`）、deprecate |
| `memory` 工具完全不可用且无 workaround       | S1   | 同上                                      |
| 安全漏洞                                     | S1   | 回退 + deprecate + 评估是否必须下线       |
| `search` 在部分环境失败，`read`/`write` 正常 | S2   | 记录 issue，7 天内发 2.0.1                |
| `/memory-init` 提示异常但可用                | S3   | 下次 patch 修                             |
| 文档/示例错误                                | S3   | 下次 patch 修                             |
