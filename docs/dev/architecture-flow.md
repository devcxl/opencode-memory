# opencode-memory 本地插件流程（v3）

> 版本: v3.0（无感观察者记忆，local-only） | 基于 OpenCode V2 插件 API (`@opencode/plugin@^2.3.2`)
> 架构概览见 [docs/architecture.md](../architecture.md)

本文件描述当前 v3 实现的实际运行路径：**单个本地插件 + 本地 Markdown 活事实表 + Git**。
v2.1 的向量索引、`daily/` 流水账、`IDENTITY.md`、`/memory-init`、`/memory-consolidate`
均已移除；远程相关流程见 `@devcxl/cabbage-memory`。

---

## 1. 系统总览

```mermaid
flowchart TB
    subgraph OC["OpenCode V2 server"]
        HOOKS["session.hook<br/>context / experimental.idle / compaction"]
        GEN["ctx.experimental.generate.text"]
        SESS["ctx.session.get / context"]
        EVT["ctx.event.subscribe"]
        TOOLS["tool.transform"]
    end

    subgraph Plugin["@devcxl/opencode-memory (apps/plugin)"]
        ENTRY["index.ts<br/>Plugin.define({ id, setup })"]
        CONFIG["loadConfig(ctx.options)<br/>config/runtime.ts"]
        STORE["FactStore<br/>store/FactStore.ts"]
        OBS["MemoryObserver<br/>observer/MemoryObserver.ts"]
        INJ["ContextInjector<br/>recall/ContextInjector.ts"]
        CACHE["SessionContextCache<br/>session/SessionContextCache.ts"]
        RESOLVER["SessionProjectResolver<br/>session/SessionProjectResolver.ts"]
        TOOL["registerMemoryTool<br/>tool/registerMemoryTool.ts"]
    end

    subgraph Disk["本地磁盘（唯一数据源）"]
        MEM[("~/.config/opencode/memory/<br/>MEMORY.md · projects/&lt;id&gt;/MEMORY.md")]
        GIT[(".git<br/>每次写入后台 commit")]
    end

    HOOKS --> ENTRY
    GEN --> OBS
    SESS --> OBS
    SESS --> RESOLVER
    EVT --> RESOLVER
    TOOLS --> TOOL
    ENTRY --> CONFIG
    ENTRY --> OBS
    ENTRY --> INJ
    ENTRY --> CACHE
    ENTRY --> RESOLVER
    ENTRY --> TOOL
    OBS --> STORE
    INJ --> STORE
    TOOL --> STORE
    STORE --> MEM
    STORE -->|BackgroundSyncQueue| GIT
```

要点：

- 没有网络调用，也没有第二份数据副本；`memoryDir` 是唯一持久化目标。
- 运行时依赖只有 `@opencode/plugin` 与 `zod`，没有 ONNX / transformers / vectra。
- 主 AI 不再主动维护记忆文件；观察者在后台完成提取，`memory` 工具只作为用户显式指令的逃生舱。

---

## 2. 插件生命周期

```mermaid
sequenceDiagram
    participant OC as OpenCode V2 server
    participant P as index.ts setup(ctx)
    participant C as loadConfig
    participant M as FactStore
    participant B as MemoryObserver
    participant I as ContextInjector
    participant R as SessionProjectResolver

    OC->>P: 加载插件并执行 setup(ctx)
    P->>C: loadConfig(ctx.options)
    alt 配置含 mode:"remote" / remote 块 / OPM_MODE=remote
        C-->>P: 抛迁移错误 → 插件加载失败可见
    else 本地配置
        C-->>P: { memoryDir, limits, observer }
    end
    P->>M: new FactStore(config)
    P->>R: new SessionProjectResolver(ctx)
    P->>I: new ContextInjector(store, limits)
    P->>B: new MemoryObserver({ ctx, store, projects, config: observer })
    P->>OC: ctx.tool.transform → 注册 memory 工具
    P->>OC: ctx.session.hook("context") → 注入记忆上下文
    P->>OC: ctx.session.hook("experimental.idle") → 后台观察
    P->>OC: ctx.session.hook("compaction") → 压缩前兜底 + 失效快照
    P->>OC: ctx.event.subscribe(session.created / session.deleted)
    Note over P,OC: setup 返回 cleanup：abort 订阅、store.flush、清空缓存与观察者状态
```

- 插件 id 固定为 `devcxl.opencode-memory`。
- 配置错误在 setup 阶段抛出（包括远程配置），不吞异常，保证"插件没加载"是可观测的。
- 事件订阅在后台任务中消费：`session.created` 用事件自带的 location 预登记项目；
  `session.deleted` 清理项目映射、上下文快照、turnCache 与观察者会话状态。

---

## 3. context 注入（每次模型请求）

```mermaid
sequenceDiagram
    participant OC as OpenCode V2 server
    participant H as context hook
    participant R as SessionProjectResolver
    participant C as SessionContextCache
    participant I as ContextInjector

    OC->>H: session.hook("context", event)
    H->>H: observer.recordModel(sessionID, event.model)
    H->>R: resolve(sessionID)
    R-->>H: projectId | null（session.location → detectProject）
    H->>C: getOrBuild(sessionID, projectId)
    alt 会话已有同项目快照
        C-->>H: 复用冻结快照
    else 首次 / 失效后
        C->>I: buildFrozenContext(projectId)
        I->>I: 读 global + project MEMORY.md<br/>按类别优先级装入 alwaysOnMaxChars
        I-->>C: instructions + memoryContext + overflowFacts
        C-->>H: 新快照
    end
    H->>OC: system.push(instructions)
    H->>OC: system.push(<memory data-only="true">...)
    opt overflowFacts 非空
        H->>I: attachOverflowRecall(event, overflowFacts)
        I->>I: 对最后一条 user 消息做纯 TS 匹配<br/>附 <recalled-memory> 到消息尾部
    end
```

- **静态指令固定**（`STATIC_MEMORY_INSTRUCTIONS`，约 230 字符），不含日期等动态内容，避免系统提示前缀抖动。
- **会话级冻结快照**：`SessionContextCache` 按 `sessionID + projectId` 缓存。只有以下情况失效：
  1. 用户通过 `memory` 工具成功写入（`onMutated`）；
  2. `compaction` 钩子结束；
  3. 会话删除或插件卸载。
     后台观察者的自动写入**不**失效当前会话快照（保护 KV Cache），新事实在新会话或压缩后生效。
- 常驻事实排序：类别 `preference → decision → pitfall → fact`，同类内项目事实优先于全局。
- 旧版 `USER.md` 与 `legacyNotes` 仅在预算有余量（≥60 字符）时追加，超出截断。
- 溢出事实不做全量注入：按当前轮 user 文本分词打分（阈值 0.25，Top 3，≤600 字符），跳过寒暄短句
  和已带召回块的消息；同一 user 消息在 tool-loop 内复用 `turnCache`，保持请求前缀稳定。

---

## 4. 后台观察者

### 4.1 空闲增量观察（`experimental.idle`）

```mermaid
flowchart TD
    A["experimental.idle → observeOnIdle(sessionID)"] --> B{"observer.enabled? /<br/>idleInFlight? / 冷却 cooldownMs?"}
    B -->|否| Z[return]
    B -->|是| C["session.get 检查 parentID"]
    C -->|subagent 子会话| Z
    C --> D["session.context() 取消息"]
    D --> E["extractSessionMessagesDigest<br/>按 lastObservedMessageId 增量"]
    E --> F{"摘要为空，或<br/>长度 < minDigestChars 且无错误信号?"}
    F -->|是| G["仅推进游标<br/>0 LLM 成本"]
    F -->|否| H["buildObserverPrompt<br/>现有 facts + 摘要"]
    H --> I["ctx.experimental.generate.text<br/>带 timeoutMs 超时"]
    I --> J["parseObserverOperations<br/>严格 JSON ops"]
    J --> K["按 scope 分组<br/>store.applyOperations"]
    K --> L["推进游标 + 更新 lastObservedAt"]
    G --> Z
    L --> Z
```

摘要提取规则：

- 只取游标之后的消息；游标不回退。
- 用户消息先剥离 `<recalled-memory>...</recalled-memory>` 注入块。
- 助手消息保留文本、工具错误（`status === "error"`）、`snapshot.files` 前 8 个文件；跳过 reasoning。
- 整体从尾部保留到 `MAX_DIGEST_CHARS = 6000`，避免超长历史撑爆 prompt。

### 4.2 压缩前兜底（`compaction`）

```mermaid
sequenceDiagram
    participant OC as OpenCode
    participant P as compaction hook
    participant O as MemoryObserver
    participant S as FactStore
    participant C as SessionContextCache

    OC->>P: session.hook("compaction", event)
    P->>O: recordModel(sessionID, event.model)
    P->>O: observeBeforeCompaction(event)
    O->>O: extractRequestMessagesDigest(event.messages)
    O->>O: sha256(messages.length + digest) 签名去重
    O->>S: applyOperations（无视冷却）
    P->>C: invalidate(sessionID)
    P->>P: injector.invalidateTurn(sessionID)
```

- `compaction` 为同步调用，超时由 `observer.timeoutMs`（默认 12 秒）控制，失败只返回 `false` 不抛错。
- 会话级异步锁：idle 重复触发由 `idleInFlight` 去重；若 idle 观察仍在进行，compaction 会等待其结束后用压缩快照兜底，不再直接跳过。
- 钩子结束刷新会话快照，让压缩后的新上下文包含最新事实。

### 4.3 观察者提示词与 JSON 协议

- 仅保留高价值、跨会话仍有用的知识：`preference` / `decision` / `pitfall` / `fact`。
- 明确排除：常规代码编辑、临时进度、寒暄、原始日志、读源码/git 就能看到的事实、任何密钥。
- 新决策覆盖旧事实时要求 `update` 指定 `id`；明确过时或被撤回时 `delete`。
- 每条单行 ≤200 字符，语言与用户一致。
- 输出严格 JSON：`{"ops":[{"op":"add"|"update"|"delete","scope":"project"|"global","id":"p1","category":"...","text":"..."}]}`，
  无变化返回 `{"ops":[]}`。
- 解析容错：剥离 Markdown code fence、截取首尾花括号、逐字段校验，丢弃非法 op。

### 4.4 模型选择

`observer.model`（配置）→ 本轮摘要中的最新 assistant 模型 → `session.get()` 返回的模型 →
`context` 钩子记录的最近模型。ID 非法时由宿主调用失败并被静默吞掉。

---

## 5. memory 工具调用分发（逃生舱）

```mermaid
flowchart TD
    A["memory 工具 execute"] --> B["参数校验（zod MemoryToolInput）"]
    B --> C["projects.resolve(sessionID)<br/>失败降级 projectId = null"]
    C --> D{"action"}
    D -->|remember| E["assertNoSecrets(text)<br/>scope 默认 project"]
    E --> F["store.applyOperations([add])"]
    F --> G{"added?"}
    G -->|是| H["onMutated → 失效快照 + turnCache<br/>返回 [scope] Remembered [id]"]
    G -->|否| I["返回 Not added + skipped 原因"]
    D -->|forget| J{"提供 id 还是 query?"}
    J -->|id| K["g* 只查 global；p* 只查 project；<br/>其他先 project 后 global"]
    J -->|query| L["findFactsByQuery 子串匹配<br/>按 scope 逐批 delete"]
    K --> M["成功后 onMutated"]
    L --> M
    D -->|list| N["读取 project / global 文档<br/>格式化列表"]
```

- 工具描述明确要求只在用户明确要求时调用。
- `remember` 长度超过 200 字符会被截断；命中密钥直接抛错。
- `forget` 的 `id` 大小写不敏感；全部作用域都找不到时返回 `No matching memory fact(s) found to forget.`。
- 工具失败会被捕获并以文本返回，不会让宿主异常。

---

## 6. 本地存储读写路径

```mermaid
flowchart LR
    subgraph Write["FactStore.applyOperations（文件互斥锁内）"]
        W1["解析目标 MEMORY.md<br/>parseFactDocument"] --> W2["delete"]
        W2 --> W3["update"]
        W3 --> W4["add"]
        W4 --> W5["规范化 + 密钥检测 + 去重<br/>+ 条数/字符预算"]
        W5 --> W6["renderFactDocument"]
        W6 --> W7["atomicWrite<br/>临时文件 + rename"]
        W7 --> W8["BackgroundSyncQueue<br/>同文件合并"]
        W8 --> W9["后台 gitCommit<br/>只 add 该文件"]
    end
```

| 阶段   | 规则                                                                                        |
| ------ | ------------------------------------------------------------------------------------------- |
| 解析   | 提取 `- [gN] ...` / `- [pN] ...`；跳过 `origin: external` 块；手写/旧版内容进 `legacyNotes` |
| delete | 先执行，为后续 update / add 腾预算；找不到记 `not_found`                                    |
| update | 就地对原 ID 改写；文本和类别都没变记 `unchanged`；超出字符预算则回滚                        |
| add    | 同批不复用刚删的 ID（先记录最大编号）；校验密钥、去重、条数与字符预算                       |
| 预算   | 全局 30 条 / 2000 字符；项目 40 条 / 3000 字符（可在 `options.limits` 覆盖）                |
| 去重   | 完全相同、长度 ≥16 的包含关系、token Jaccard ≥ 0.8                                          |
| 提交   | 无变更不 commit；被 `.gitignore` 忽略的路径跳过；失败只打日志                               |
| 卸载   | `store.flush()` 等待后台队列收敛                                                            |

索引与回收：没有索引文件，也没有 daily 流水账；Markdown 本身就是全部数据，删除/改写会直接反映到下一份文档。

---

## 7. 目录结构与职责

| 路径                                                | 职责                                                   |
| --------------------------------------------------- | ------------------------------------------------------ |
| `apps/plugin/src/index.ts`                          | 插件入口：setup、工具/钩子注册、事件订阅与清理         |
| `apps/plugin/src/config/runtime.ts`                 | JSONC 配置解析、limits/observer 解析、远程配置迁移守卫 |
| `apps/plugin/src/store/FactStore.ts`                | 活事实表解析/渲染、原子批量操作、去重、预算、后台 Git  |
| `apps/plugin/src/observer/MemoryObserver.ts`        | 无感后台观察者：节流、会话锁、LLM 调用与压缩兜底       |
| `apps/plugin/src/observer/digest.ts`                | 增量会话消息摘要与压缩前请求消息摘要提取               |
| `apps/plugin/src/observer/operations.ts`            | 观察者提示词与严格 JSON 操作解析                       |
| `apps/plugin/src/recall/ContextInjector.ts`         | 常驻注入、预算分层、溢出微召回与召回块构造             |
| `apps/plugin/src/session/SessionContextCache.ts`    | 会话级冻结注入快照                                     |
| `apps/plugin/src/session/SessionProjectResolver.ts` | session → project 解析与缓存                           |
| `apps/plugin/src/tool/registerMemoryTool.ts`        | `memory` 逃生舱工具（remember / forget / list）        |
| `apps/plugin/src/utils/projectDetector.ts`          | git remote → repo 根 → 目录名+哈希 三级项目识别        |
| `apps/plugin/src/utils/projectId.ts`                | projectId 路径安全校验                                 |
| `apps/plugin/src/utils/secretGuard.ts`              | 密钥模式检测与写入拦截                                 |
| `apps/plugin/src/utils/textMatch.ts`                | 中英文分词、Jaccard 去重、相关性打分                   |
| `apps/plugin/src/utils/debugLog.ts`                 | `OPM_DEBUG=1` 门控调试日志（不输出对话/事实内容）      |
| `apps/plugin/src/utils/asyncMutex.ts`               | keyed 异步互斥锁                                       |
| `apps/plugin/src/utils/backgroundQueue.ts`          | 带 flush 栅栏、同文件合并的后台同步队列                |
| `apps/plugin/src/utils/atomicWrite.ts`              | 临时文件 + rename 原子写入                             |
| `apps/plugin/src/utils/git.ts`                      | 确保 git 仓库、单文件提交、路径穿越校验                |
| `apps/plugin/src/release/`                          | dist-tag 推导与校验（发布流程）                        |

---

## 8. 关键路径速查

- 插件加载：`index.ts setup(ctx) → loadConfig → 注册 tool / context / experimental.idle / compaction hooks / 事件订阅`
- 上下文注入：`context hook → recordModel → resolve projectId → SessionContextCache.getOrBuild → system.push(instructions, memoryContext)`
- 溢出召回：`overflowFacts → 最后一条 user 消息 → tokenize + scoreFactRelevance → attach <recalled-memory>`（写回 event.messages）
- 空闲观察：`experimental.idle → observeOnIdle → 门禁/冷却 → session.context → digest → generate.text → parse ops → FactStore.applyOperations`
- 压缩兜底：`compaction → observeBeforeCompaction → digest 签名去重 → applyOperations → 失效会话快照与 turnCache`
- 写入落地：`applyOperations（文件锁）→ delete / update / add 校验 → renderFactDocument → atomicWrite → BackgroundSyncQueue → gitCommit`
- 工具调用：`memory execute → 校验 → scope 解析 → remember / forget / list → 成功写入触发 onMutated`
- 配置守卫：`mode:"remote"` / `remote` / `OPM_MODE=remote` → setup 抛迁移错误 → 指向 `@devcxl/cabbage-memory`
