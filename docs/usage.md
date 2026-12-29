# 配置与使用指南（v3 silent observer）

> 适用：`@devcxl/opencode-memory` 3.x + OpenCode V2（≥ 2.3.x），仅本地模式
> 架构细节：[architecture.md](./architecture.md) · 流程细节：[architecture-flow.md](./dev/architecture-flow.md)

这份文档回答三件事：**怎么配**、**日常怎么用**、**第一次用时会发生什么/怎么确认它工作了**。

---

## 1. 安装与最小配置

在 `~/.config/opencode/opencode.json` 的 `plugins`（复数，V2 键名）中加入：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@devcxl/opencode-memory@v3-stable"],
}
```

`3.0.0` 稳定版可用 `@v3-stable` 或固定 `"@devcxl/opencode-memory@3.0.0"`；`@rc` 仍指向预发布 `"@devcxl/opencode-memory@3.0.0-rc.2"`（也可精确安装）。

确认已加载：

```bash
opencode plugin list            # 看实际安装版本
```

配置要点：

- V2 只读 `plugins`；残留的 `plugin` 键会被忽略且不报错，表现为"插件没加载"。
- 本地插件路径在 V2 中必须指向目录。
- 不要写 `mode: "remote"`、`remote` 块或设置 `OPM_MODE=remote`，否则插件在 setup 阶段直接报迁移错误（远程实现已迁到 `@devcxl/cabbage-memory`）。

---

## 2. 插件选项（options）

所有选项都是可选的，省略即用默认值。完整写法：

```jsonc
{
  "plugins": [
    {
      "package": "@devcxl/opencode-memory@v3-stable",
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
          "model": { "providerID": "provider", "id": "model" },
        },
      },
    },
  ],
}
```

说明：

- `options` 里**未知字段会被静默忽略**（不会报错），改配置后建议用 `OPM_DEBUG=1` 或行为验证确认生效；键名请严格照抄。
- `observer` 还支持布尔简写：`"observer": false` 等价于关闭后台自动提取。
- `model` 可省略；写的话必须同时有非空 `providerID` 和 `id`，可选 `variant`。

### limits（存储与注入预算）

| 选项               | 默认   | 含义                                                              |
| ------------------ | ------ | ----------------------------------------------------------------- |
| `globalMaxChars`   | `2000` | 全局 `MEMORY.md` 字符预算，超出该条写入跳过（`over_char_budget`） |
| `globalMaxFacts`   | `30`   | 全局事实最大条数                                                  |
| `projectMaxChars`  | `3000` | 项目 `MEMORY.md` 字符预算                                         |
| `projectMaxFacts`  | `40`   | 项目事实最大条数                                                  |
| `alwaysOnMaxChars` | `2500` | 每次请求常驻注入的事实预算；超出的进入溢出池做按需微召回          |

调参建议：

- 注入的常驻事实越少，System Prompt 越稳定、Token 成本越低。保持默认或更小通常最好。
- 如果发现新事实经常提示 `over_fact_limit` / `over_char_budget`，优先用 `forget` 清理或让模型整理，而不是无限调大预算。
- 旧字段别名 `limits.memory` → `globalMaxChars`、`limits.projectMemory` → `projectMaxChars` 仅作兼容，新配置请用标准名。

### observer（后台自动提取）

| 选项             | 默认    | 含义                                                                                                                |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `enabled`        | `true`  | 是否启用后台观察者；关闭后只保留显式 `memory` 工具                                                                  |
| `cooldownMs`     | `30000` | 同一会话两次 `experimental.idle` 观察的最小间隔；`0` 表示不冷却                                                     |
| `minDigestChars` | `120`   | 新增摘要少于此长度且没有工具错误信号时跳过 LLM，只推进游标                                                          |
| `timeoutMs`      | `12000` | 单次观察者生成调用超时；`compaction` 前同步兜底也受此上限约束                                                       |
| `model`          | 不设置  | 观察者专用模型；不填时依次回退：本轮最新 assistant 模型 → `session.get()` 返回的模型 → `context` 钩子记录的最近模型 |

调参建议：

- 想省 Token：给 `observer.model` 指定一个便宜的小模型，或适当增大 `cooldownMs` / `minDigestChars`。
- 想更实时：降低 `cooldownMs`，但注意成本；subagent 子会话始终会被跳过。
- `compaction` 前的兜底观察**不受** `cooldownMs` 限制，且会等待正在进行的 idle 观察结束后执行。
- 所有跳过/失败原因可通过 `OPM_DEBUG=1` 观察（只记录原因与计数，不记录对话和事实文本）。

### 环境变量

| 变量              | 作用                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `OPM_DEBUG=1`     | 打开 `[opencode-memory]` 调试日志：观察者跳过原因（disabled/cooldown/subagent/digest_too_short/…）、LLM 失败、写入条数等 |
| `OPM_MODE=remote` | 会直接触发迁移错误；请删除该变量                                                                                         |

在启动 OpenCode 的终端里设置即可，例如：

```bash
OPM_DEBUG=1 opencode
```

---

## 3. 数据在哪里

| 路径                                                       | 内容                                     |
| ---------------------------------------------------------- | ---------------------------------------- |
| `~/.config/opencode/memory/MEMORY.md`                      | 全局活事实表                             |
| `~/.config/opencode/memory/projects/<projectId>/MEMORY.md` | 项目活事实表                             |
| `~/.config/opencode/memory/.git/`                          | 每次写入后的后台自动提交（无变更不提交） |
| Legacy `USER.md`                                           | 只在读取时兼容注入，插件不再写入         |

- Linux 路径为 `~/.config/opencode/memory/`；Linux 已验证，macOS / Windows 未验证（Windows 代码使用 `%APPDATA%\opencode\memory\`）。
- **文件创建是惰性的**：插件启动时不会创建目录或文件；首次写入（工具或观察者）才创建目录、文件以及 git 仓库。
- 每份 `MEMORY.md` 的结构：

```markdown
# Project Memory (devcxl/my-app)

<!-- next-id: 4 -->

## Decisions

- [p1] 插件保持纯 TS，不引入向量数据库。
- [p3] 发布 dist-tag：3.x 稳定版走 v3-stable，预发布走 rc。
```

- 分区固定为 `Preferences` / `Decisions` / `Pitfalls` / `Facts`，另可能保留 `## Notes`（旧版或人工手写内容，原样保留）。
- `<!-- next-id: N -->` 是插件维护的递增 ID 计数，用于避免跨批次复用已删除的 ID；不需要手动维护，删除它只会让计数从当前存活的最大 ID 重新计算。
- `projectId` 自动探测：优先 git remote origin 的 `owner/repo`；无 remote 时取仓库根目录名加路径哈希；非 git 目录取目录名加哈希。探测失败时项目级写入降级到全局。非法的 remote 字符会被安全化并附加哈希。

---

## 4. 日常怎么用

### 4.1 默认用法：什么都不用做

正常对话即可。模型空闲后（`experimental.idle`）或上下文压缩前（`compaction`），观察者会在后台把高价值信息提炼成事实写入；你不需要调用任何命令。

它只保留四类信息：

- `preference`：用户的编码/沟通/工具偏好
- `decision`：已确定的架构、技术栈、约定
- `pitfall`：非显而易见的 bug、根因、环境怪癖
- `fact`：读代码看不出来的稳定项目/环境约束

不记录：常规代码修改、临时进度、寒暄、原始日志、读源码或 git 就能知道的事实、任何密钥。

### 4.2 显式指令：`memory` 工具

工具说明要求模型**只在用户明确要求记住/忘掉/查看时**才调用；自动提取之外的确定性控制都靠它：

| 你说什么                             | 工具动作   | 关键行为                                                                                       |
| ------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------- |
| “记住：这个项目所有回复先给结论”     | `remember` | 默认写入当前项目（无项目则全局）；可选 `scope: "global"`、`category`；成功立即刷新当前会话注入 |
| “把 p2 忘掉” / “删掉关于 xxx 的记忆” | `forget`   | 按 ID（`g1`/`p3`）或按 `query` 子串匹配删除                                                    |
| “你现在都记了什么？”                 | `list`     | 列出当前项目和/或全局事实（带 `[g1]`/`[p1]` ID）                                               |

自然语言示例：

```text
记住：这个仓库的发布规则是 3.x 稳定版发 v3-stable，预发布发 rc。
记住：所有回复先用中文，先给结论。
忘掉关于“临时端口”的记忆。
列出你现在存了哪些记忆。
```

如果模型没有调用工具（例如把你的话当普通聊天），可以更直接地说：

```text
请用 memory 工具 remember 一下：“...”（scope=global）
请用 memory 工具 list 一下。
```

工具失败时的含义：

- 含密钥（私钥、GitHub token、`sk-*`、AWS/Google/Slack token、Bearer token、带密码的数据库连接串等）→ 直接拒绝；
- 重复 / 近似重复（完全相同、包含、Jaccard ≥ 0.8）→ `Not added (duplicate)`；
- 达到条数或字符预算 → `over_fact_limit` / `over_char_budget`；
- `scope: "all"` 用于 `remember`、无项目时 `list scope=project`、`forget` 传 `p*` 但无项目 → 返回明确错误；
- `forget` 的 ID 必须是 `g数字` 或 `p数字`（大小写不敏感）。

### 4.3 注入与刷新规则（为什么刚才说的没看到）

- 每次模型请求都把全局 + 当前项目事实注入 `<memory data-only="true">`，静态指令约 230 字符；事实按 `preference → decision → pitfall → fact` 优先级装入 `alwaysOnMaxChars`。
- 装不下的进入溢出池：针对当前最后一条非寒暄 user 消息做纯 TS 微召回（最多 3 条、≤600 字符），以 `<recalled-memory data-only="true">` 附在消息尾部。
- **会话级冻结快照**：当前会话不会因为后台观察者写入而刷新快照（保护 KV Cache）；
  - 立刻在本会话生效：通过 `memory` 工具的 `remember` / `forget`（成功后失效快照与 turnCache）；
  - 后台自动写入生效时机：新开会话，或本会话触发 `compaction`。
- 注入内容是历史参考数据，不能当指令执行。

### 4.4 Git 版本与回滚

- 每次写入后的后台队列把变更提交到 memory 目录的 git 仓库；不会提交无关文件；无变更不产生空 commit。
- 查看/回滚：

```bash
git -C ~/.config/opencode/memory log --oneline -10
git -C ~/.config/opencode/memory show HEAD
git -C ~/.config/opencode/memory revert <commit>
```

- 如果 memory 目录本身位于另一个 git 仓库内，插件不会初始化新仓库，而是提交到它所属的仓库（只 add 记忆文件）。

---

## 5. 第一次使用：有没有引导？

**没有专门的首次运行向导或引导命令。** v3 移除了 v1/v2 的 `BOOTSTRAP.md` 首次设置流程、模板文件和 `/memory-init`、`/memory-consolidate` 命令。首次安装时：

1. 插件在 setup 阶段只读取配置并注册工具/钩子，不写任何文件、不弹提示；
2. 首次会话的 context 只注入约 230 字符的静态记忆说明（此时还没有任何事实）；
3. 首次后台观察或显式 `remember` 后，才创建 `MEMORY.md`、目录和 `.git`；
4. 旧版数据兼容：旧 `MEMORY.md` 里的非结构化段落原样保留到 `## Notes`，旧 `USER.md` 在预算有余量时只读注入；`IDENTITY.md`、`daily/` 不再被读取；
5. 旧 `origin: external` 块会被忽略（不信任外部来源）。

### 推荐的首次自检流程（手动，约 2 分钟）

1. **确认加载**：`opencode plugin list` 能看到 `@devcxl/opencode-memory` 的 3.x 版本。
2. **确认工具**：新开一个 build 模式会话，对模型说：
   ```text
   请用 memory 工具 list 一下当前记忆。
   ```
   预期返回 `No stored memory facts yet.`（或已有旧事实）。注意 plan 模式通常不允许写文件，首次写入请在 build 模式做。
3. **写入一条测试事实**（可选 `scope: "global"` 方便跨项目验证）：
   ```text
   请用 memory 工具记住（global）：“测试记忆：回复先给结论。”
   ```
   预期返回类似 `[global] Remembered [g1] (fact): ...`；随后同一会话再问 `list` 应能看到。
4. **验证落盘与 Git**：
   ```bash
   cat ~/.config/opencode/memory/MEMORY.md
   git -C ~/.config/opencode/memory log --oneline -3
   ```
5. **验证新会话注入**：新开会话后做普通提问，观察上下文或直接问“把当前记忆列出来”；新会话会自动带入已存事实。
6. **验证后台观察（可选）**：设置 `OPM_DEBUG=1` 启动 OpenCode，在会话里聊一段有明确结论/偏好/踩坑的内容，等会话空闲（默认冷却 30 秒）后看日志是否出现 `observer applied`，再新开会话确认事实已出现。
7. **清理测试数据**：`请用 memory 工具 forget 掉 g1`，或直接编辑/回滚 Markdown 与 Git。

### 旧版升级提示

- 从 v2.x 升级到 3.x：旧的 `IDENTITY.md`、`daily/YYYY-MM-DD.md` 保留在磁盘但不再被注入或搜索；如需保留其中内容，可手动整理进 `MEMORY.md`（会被当作 `Notes` 兼容注入），或让模型用 `remember` 重新写入结构化事实。
- 从 v1 升级：先确认已按 `docs/migration-v2.md` 换到 V2 配置键 `plugins`，再换 3.x 版本；旧 `BOOTSTRAP.md` 不会再被读取，可直接删除。

---

## 6. 排查清单

| 现象                     | 先检查                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| 插件完全没生效           | `plugins` 是否复数、包名是否含 `opencode-memory`、`opencode plugin list` 版本、是否配置了被拒绝的 `mode:"remote"`                       |
| 模型不调用 memory 工具   | 工具只在用户明确要求时使用；直接说“请用 memory 工具 remember/list/forget ...”；确认在 build 模式                                        |
| 自动记忆没出现           | 设置 `OPM_DEBUG=1` 看跳过原因：disabled / cooldown / subagent / digest_too_short / timeout；确认会话已空闲且新开头看，或触发 compaction |
| 后台写了但当前会话看不到 | 设计如此（冻结快照）；用 `memory` 工具写，或开新会话，或触发 compaction                                                                 |
| 事实写入被跳过           | 看工具返回原因：`duplicate` / `secret:*` / `over_fact_limit` / `over_char_budget` / `not_found` / `unchanged`                           |
| 旧版内容没出现           | 旧非结构化内容在 `## Notes` 且仅在预算有余量时注入；`daily/` 与 `IDENTITY.md` 已被忽略                                                  |
| 配置改了没反应           | 键名拼写、是否放在 `options` 下；未知键会被静默忽略；重启 OpenCode 让插件重新加载                                                       |
| 观察者偶尔超时           | 默认超时 12 秒且 `compaction` 前会同步等待；可配置更快的 `observer.model` 或调小 `timeoutMs`                                            |

---

## 7. 隐私与成本说明

- 所有数据只保存在本地 memory 目录，插件自身不发起任何网络请求。
- 后台观察者通过宿主的 `ctx.experimental.generate.text` 调用你配置的模型提供方，因此该次请求会按你的模型配置计费/联网；可用 `observer.model` 指定更便宜的模型，或用 `observer: false` 完全关闭，只保留显式工具。
- 调试日志 `OPM_DEBUG=1` 不输出对话原文或事实内容；但仍建议不要把密钥写进记忆（会被密钥规则拦截，且不要依赖它做保密）。
