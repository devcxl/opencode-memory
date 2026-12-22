# `@devcxl/opencode-memory` v3 架构全景指南（无感观察者记忆）

> 架构范式：**纯本地、零重依赖、后台静默观察者记忆（Silent Observer Memory）**  
> 运行时依赖：仅 `@opencode/plugin@^2.3.2` + `zod@^4.6.7`（已彻底移除 `@huggingface/transformers`、ONNX 与 `vectra`）

`@devcxl/opencode-memory` v3 把记忆从“主 AI 兼职维护的重型笔记库”重构为“**后台静默维护的极简活事实表**”：

- **唯一真源（SSOT）**：本地磁盘上人类一眼可读的 Markdown 活事实表 + 自动 Git 审计历史。
- **后台无感维护**：主 AI 专注写代码；插件在 `experimental.idle`（空闲后台异步）与 `compaction`（压缩前兜底）自动提取增量对话，调用无状态 `ctx.experimental.generate.text` 执行语义级 **`ADD / UPDATE / DELETE / NOOP`**。
- **超低常驻 Token + 零召回盲区**：静态指令仅 ~230 chars；精炼后的全局与项目活事实默认 ≤ 2,500 chars 直接常驻冻结注入（100% 保护 KV Cache），超出部分由 `<1ms` 纯 TS 微召回附着到当前 `user` 消息尾部。

---

## 1. 系统架构图

```mermaid
flowchart TB
    subgraph Host["OpenCode V2 Server 宿主"]
        H_CTX["session.hook('context')"]
        H_IDLE["session.hook('experimental.idle')"]
        H_CMP["session.hook('compaction')"]
        H_GEN["ctx.experimental.generate.text"]
        H_SESS["ctx.session.get / context"]
        H_EVT["ctx.event.subscribe"]
    end

    subgraph Plugin["@devcxl/opencode-memory v3 (apps/plugin/src)"]
        IDX["index.ts<br/>插件注册与生命周期编排"]
        CFG["config/runtime.ts<br/>JSONC 配置解析 + 远程迁移守卫"]
        PROJ["session/SessionProjectResolver.ts<br/>utils/projectDetector.ts"]
        CACHE["session/SessionContextCache.ts<br/>会话级冻结快照"]
        OBS["observer/MemoryObserver.ts<br/>跳过 subagent / 游标增量 / 节流 / JSON Diff"]
        INJ["recall/ContextInjector.ts<br/>超薄常驻注入 + <1ms 溢出微召回"]
        STORE["store/FactStore.ts<br/>活事实表解析渲染 / 密钥去重 / 预算 / Git"]
        TOOL["tool/registerMemoryTool.ts<br/>极简逃生舱 (remember / forget / list)"]
    end

    subgraph Disk["~/.config/opencode/memory/"]
        D_GLOBAL["MEMORY.md (全局活事实, ≤30条 / 2000 chars)"]
        D_PROJ["projects/&lt;projectId&gt;/MEMORY.md (项目活事实, ≤40条 / 3000 chars)"]
        D_GIT[".git/ 自动版本追踪"]
    end

    IDX --> CFG & PROJ & CACHE & OBS & INJ & STORE & TOOL
    H_IDLE -->|后台异步| OBS
    H_CMP -->|压缩前兜底| OBS
    OBS --> H_SESS & H_GEN & STORE
    H_CTX --> PROJ & CACHE & INJ
    INJ --> STORE
    TOOL --> PROJ & STORE
    STORE --> D_GLOBAL & D_PROJ & D_GIT
    H_EVT --> PROJ & CACHE & OBS
```

---

## 2. 本地磁盘格式

```text
~/.config/opencode/memory/
├── .git/                           # 自动版本追踪（可回滚任意后台修改）
├── MEMORY.md                       # 全局活事实表（跨项目偏好、习惯）
└── projects/
    └── <projectId>/
        └── MEMORY.md               # 项目活事实表（架构决策、踩坑、环境约束）
```

每份 `MEMORY.md` 按 4 个固定分区组织，每条带极短稳定 ID（全局 `[g1]..[gN]`、项目 `[p1]..[pN]`），无 HTML 时间戳噪音：

```markdown
# Project Memory (devcxl/opencode-memory)

## Preferences

- [p1] 回复保持简洁中文，架构改动前先对齐方案。

## Decisions

- [p2] 插件采用纯 TS 零重依赖架构，不引入 ONNX/Vectra。

## Pitfalls

- [p3] 离线沙盒运行 pnpm 会因 Corepack 联网挂起，直接运行 tsc 与 bun test。
```

- **向后兼容**：读取历史 v2 `MEMORY.md` 时自动剥离 HTML 时间戳与 `origin: external` 不可信块，并将非结构化手写段落保留在 `## Notes` 中；若磁盘存在旧 `USER.md`，在注入时做只读兼容不丢数据。

---

## 3. 核心工作链路

### 3.1 后台静默观察（`observer/MemoryObserver.ts`）

1. **双触发**：`session.hook("experimental.idle")` 后台 `void` 异步执行（0ms 阻塞用户）；`session.hook("compaction")` 同步兜底避免历史被压缩前遗漏。
2. **四道节流与隔离门**：
   - 检查 `session.parentID`，自动跳过 subagent 子会话；
   - 按 `sessionID` 维护 `lastObservedMessageId` 增量游标，绝不重复消费历史消息；
   - 增量有效文本 `< minDigestChars`（默认 `120`）且无工具报错时仅推进游标跳过（0 LLM 成本）；
   - `idle` 触发遵守 `cooldownMs`（默认 `30s`）冷却；支持 `options.observer.model` 指定独立便宜模型。
3. **语义合并**：把现有活事实 + 增量对话摘要（含精简工具错误与 `snapshot.files`）交给无状态 LLM，输出严格 JSON `{"ops": [...]}`（`add` / `update` / `delete` 或空数组 `NOOP`），经密钥拦截、去重与预算检查后原子落盘并异步 `git commit`。

### 3.2 超薄注入与溢出微召回（`recall/ContextInjector.ts`）

- **System Prompt 冻结两段**：Part 1 为 ~230 chars 静态指令（声明 `<memory data-only="true">` 信任边界）；Part 2 为会话级冻结活事实块（后台 `idle` 更新不破坏当前会话 KV Cache，新会话或 `compaction` 后自然生效）。
- **自动分层**：总长 ≤ `alwaysOnMaxChars`（默认 `2,500` chars）时全量常驻；超限时优先常驻 `Preferences` 与 `Decisions`，其余事实由 `<1ms` 纯 TS 词元匹配按本轮非寒暄 `user` 消息微召回 Top 3（≤ 600 chars）附着于最新 `user` 消息尾部。

### 3.3 极简逃生舱工具（`tool/registerMemoryTool.ts`）

仅暴露 3 个动作供用户口头明确要求时调用：

- `remember(text, scope?, category?)` — 立即保存并刷新当前会话快照；
- `forget(id? | query?, scope?)` — 按短 ID（如 `p3`/`g1`）或子串删除并刷新快照；
- `list(scope?)` — 列出当前存储的活事实。

---

## 4. 代码目录速查

| 模块路径                                     | 核心职责                                                                                                                            |
| :------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `apps/plugin/src/index.ts`                   | 插件入口：注册逃生舱工具、`context` / `experimental.idle` / `compaction` 钩子与生命周期清理                                         |
| `apps/plugin/src/config/runtime.ts`          | JSONC 配置解析、`limits` 与 `observer` 配置、远程配置迁移守卫                                                                       |
| `apps/plugin/src/store/FactStore.ts`         | Markdown 活事实解析/渲染、短 ID 分配、原子 `ADD/UPDATE/DELETE`、预算与后台 Git 留痕                                                 |
| `apps/plugin/src/observer/MemoryObserver.ts` | 无感后台观察者：游标增量、subagent 跳过、冷却、会话锁与压缩兜底                                                                     |
| `apps/plugin/src/observer/digest.ts`         | 会话消息摘要与压缩前请求消息摘要提取                                                                                                |
| `apps/plugin/src/observer/operations.ts`     | 观察者提示词与严格 JSON 操作解析                                                                                                    |
| `apps/plugin/src/recall/ContextInjector.ts`  | 超薄常驻注入与 `<1ms` 溢出微召回（KV Cache 友好）                                                                                   |
| `apps/plugin/src/tool/registerMemoryTool.ts` | 极简 3-action 用户逃生舱工具（`remember` / `forget` / `list`）                                                                      |
| `apps/plugin/src/session/`                   | `SessionProjectResolver`、`SessionContextCache`                                                                                     |
| `apps/plugin/src/utils/`                     | `atomicWrite`、`asyncMutex`、`backgroundQueue`、`debugLog`、`fs`、`git`、`projectDetector`、`projectId`、`secretGuard`、`textMatch` |
| `apps/plugin/src/release/`                   | 发布流程 `dist-tag` 计算与校验 CLI                                                                                                  |
