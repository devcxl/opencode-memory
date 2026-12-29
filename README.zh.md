<div align="center">

# @devcxl/opencode-memory

[![npm version](https://img.shields.io/npm/v/@devcxl/opencode-memory)](https://www.npmjs.com/package/@devcxl/opencode-memory)
[![npm downloads](https://img.shields.io/npm/dm/@devcxl/opencode-memory)](https://www.npmjs.com/package/@devcxl/opencode-memory)
[![license](https://img.shields.io/npm/l/@devcxl/opencode-memory)](./LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/devcxl/opencode-memory/ci.yml?branch=main)](https://github.com/devcxl/opencode-memory/actions)

[English](./README.md) | [中文](./README.zh.md)

基于 Markdown 的 OpenCode 本地记忆插件（仅本地模式）。后台静默观察者 + 极简活事实表。

</div>

## 该装哪个版本？

本包涉及三条线：V1 维护线、2.x 历史线与当前的 3.x 目标线。请按 **OpenCode 版本**与 npm 实际状态选择：

| 你的 OpenCode       | 安装写法                                                  | 配置键    | npm 实际状态 / 版本线                                  |
| ------------------- | --------------------------------------------------------- | --------- | ------------------------------------------------------ |
| V1                  | `plugin: ["@devcxl/opencode-memory"]` 或固定 `@1.2.1`     | `plugin`  | `latest` → `1.2.1`（V1 维护线）                        |
| V2（≥ 2.3.x）       | `plugins: ["@devcxl/opencode-memory@v3-stable"]` 或固定 `@3.0.0` | `plugins` | `v3-stable` → `3.0.0`（3.x 稳定版）；`rc` → `3.0.0-rc.2`（预发布） |
| V2（≥ 2.3.x）旧架构 | `plugins: ["@devcxl/opencode-memory@2.0.0-rc.1"]`（仅精确版本） | `plugins` | 2.x 历史线：只发布过 `2.0.0-rc.1`，无 `2.0.0` 稳定版，**无 `v2`/`v2-stable` tag** |

当前 npm dist-tags（2026-12-29）：`latest=1.2.1`、`v3-stable=3.0.0`、`rc=3.0.0-rc.2`，没有 `v2`/`v2-stable`。

- `latest` 刻意停留在 V1 线：V1 用户会被 `latest` 自动更新，而 V2-only 的包在 V1 里根本无法加载。
- **2.x 是历史线**：上一代向量/daily 架构只发布过预发布 `2.0.0-rc.1`（已不再由 `rc` 指向，仍可按精确版本安装），稳定版未发布并已由 3.x 线取代；不要按 `@v2` 安装，它不是合法 npm dist-tag（也不存在 `v2-stable`）。
- **3.x 是当前线**：`3.0.0` 是 `v3-stable` dist-tag 上的稳定版；`rc` 仍指向预发布 `3.0.0-rc.2`（也可按精确版本安装）。

- 需要 **OpenCode 2.3.x**（运行时依赖 `@opencode/plugin@^2.3.2`）。
- 运行时依赖只有 `@opencode/plugin` 与 `zod`——没有 ONNX，也没有向量数据库。
- **仅 Linux 经过验证；macOS 与 Windows 未验证。**
- **仅本地模式。** 本仓库不包含远程 Provider、Worker、Web 管理台或共享包。
- 从 V1 迁移、降级或排查失败：见 [docs/migration-v2.md](./docs/migration-v2.md)。

### 远程记忆

远程记忆服务（Cloudflare Worker + Web 管理台）及其客户端已迁移到
[`@devcxl/cabbage-memory`](https://github.com/devcxl/cabbage-memory)。配置里仍写着
`mode: "remote"`（或传入 `remote` 配置块）时会直接报迁移错误，而不会静默退回本地文件。

## 安装

在 OpenCode V2 的 `~/.config/opencode/opencode.json` 中添加：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@devcxl/opencode-memory@v3-stable"],
}
```

> 注意：`3.0.0` 是 `v3-stable` dist-tag 上的稳定版。请使用 `@v3-stable` 或固定 `@3.0.0`；`rc` 仍指向预发布 `3.0.0-rc.2`，`latest` 仍是 `1.2.1`（V1 线）。

需要可复现安装时固定精确版本：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@devcxl/opencode-memory@3.0.0"],
}
```

OpenCode V1 的配置键是 `plugin`，并且应使用 V1 线：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@devcxl/opencode-memory"],
}
```

注意：

- V2 读取的是 `plugins`（复数）。残留的 `plugin` 键会被 V2 忽略，插件不会加载，也不会有任何提示。
- `@v3-stable` 是 dist-tag 而非精确版本：未固定的 npm 插件会被 OpenCode 检查更新。需要可复现安装就固定 `@3.0.0`。
- `opencode plugin list` 可以查看实际安装的版本；`opencode plugin check` 会检查可更新版本
  （也可以用 `opencode plugin add @devcxl/opencode-memory@v3-stable` 添加）。
- V2 中的本地插件路径必须指向目录。

### 选项（可选）

`limits` 与 `observer` 都可以通过插件 `options` 配置。对象形式的 `package` 字段同样是一个包 spec：
里面要写 `@v3-stable`（或精确版本）；省略版本会解析到 `latest`，也就是 V1 线。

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
          // 可选：为观察者指定独立模型
          // "model": { "providerID": "provider", "id": "model" }
        },
      },
    },
  ],
}
```

| 选项                      | 默认值       | 作用                                  |
| ------------------------- | ------------ | ------------------------------------- |
| `limits.globalMaxChars`   | `2000`       | 全局 `MEMORY.md` 字符预算             |
| `limits.globalMaxFacts`   | `30`         | 全局 `MEMORY.md` 最大条数             |
| `limits.projectMaxChars`  | `3000`       | 项目 `MEMORY.md` 字符预算             |
| `limits.projectMaxFacts`  | `40`         | 项目 `MEMORY.md` 最大条数             |
| `limits.alwaysOnMaxChars` | `2500`       | 常驻注入预算，超出部分进入溢出微召回  |
| `observer.enabled`        | `true`       | 是否启用后台事实提取                  |
| `observer.cooldownMs`     | `30000`      | 同一会话两次空闲观察的最小间隔        |
| `observer.minDigestChars` | `120`        | 触发观察者 LLM 调用的最小新增摘要长度 |
| `observer.timeoutMs`      | `12000`      | 单次观察者生成调用超时                |
| `observer.model`          | 当前会话模型 | 可为观察者指定独立模型                |

`OPM_DEBUG=1` 打开调试日志；`OPM_MODE=remote` 会以迁移错误被拒绝。

## 记忆文件

| 文件                              | 用途                                                           |
| --------------------------------- | -------------------------------------------------------------- |
| `MEMORY.md`                       | 全局活事实表（跨项目偏好、决策、踩坑、事实）                   |
| `projects/<project-id>/MEMORY.md` | 项目级活事实表                                                 |
| `.git/`                           | 每次后台修改的自动版本历史                                     |
| `USER.md`                         | 旧版本遗留的用户档案，只读兼容；不再写入，仅在预算有余量时注入 |

每份 `MEMORY.md` 按 4 个固定分区（`Preferences`、`Decisions`、`Pitfalls`、`Facts`）组织，
每条带短稳定 ID（全局 `g1`…`gN`，项目 `p1`…`pN`）：

```markdown
# Project Memory (devcxl/opencode-memory)

## Preferences

- [p1] 回复保持简洁中文，架构改动前先对齐方案。

## Decisions

- [p2] 插件采用纯 TS 零重依赖架构，不引入 ONNX/Vectra。
```

旧版 `MEMORY.md` 或人工手写的非结构化内容会保留在 `## Notes` 中，不会被静默丢弃；标记
`origin: external` 的块会被忽略。projectId 从 session 的 location 通过 git 自动检测；检测失败时
降级为全局记忆。

## 存储位置

- **Linux**: `~/.config/opencode/memory/`
- **macOS**: `~/.config/opencode/memory/`（未验证）
- **Windows**: `%APPDATA%\opencode\memory\`（未验证）

## 首次使用

3.x 没有设置向导、`BOOTSTRAP.md` 或 `/memory-init` 命令。插件静默启动，首次写入时才
创建记忆文件（以及 git 仓库）。自检方式：让模型用 `memory` 工具 `list`（应返回
`No stored memory facts yet.`），再 `remember` 一条测试事实，确认当前会话与新会话都能看到。
后台观察者写入只会在新会话、compaction 后或显式工具写入后对当前会话可见。逐步的首次使用
清单见 [配置与使用指南](./docs/usage.md)。

## 记忆是怎么工作的

### 后台静默提取（观察者）

- 在 `experimental.idle` 时异步提取上次观察之后的新对话（绝不阻塞用户）；subagent 子会话会被跳过。
- 新对话被压缩成有界摘要（用户文本、助手结论、工具错误、修改文件列表）。摘要太短且没有错误
  信号时不调用 LLM。
- 观察者把现有事实 + 摘要交给无状态 `ctx.experimental.generate.text`，要求返回严格 JSON
  `{"ops": [...]}`（`add` / `update` / `delete`）；空数组表示无变化。
- 上下文压缩前会同步执行同样的提取作为兜底，避免即将被压缩的历史丢失事实。
- 每条事实会规范化为单行（≤200 字符），经过密钥检测、近似去重（完全相同／包含／Jaccard ≥ 0.8）
  以及条数和字符预算检查。
- 写入是原子的、按文件串行，并在后台上报到记忆目录的 git 仓库。

### 上下文注入

- `MEMORY.md` 与当前项目的 `MEMORY.md` 会拆成有序 `SystemPart` 注入 system prompt：一段约 230
  字符的静态指令，加上**会话级冻结快照**以保护 KV Cache。后台观察者的更新不会打断当前会话缓存，
  新会话、上下文压缩后或用户显式 `remember` / `forget` 后才会生效。
- 常驻事实按类别优先级排序（`preference` → `decision` → `pitfall` → `fact`，同类项目事实优先于
  全局），在 `limits.alwaysOnMaxChars` 预算内装入。
- 装不下的事实进入溢出池。对每条非寒暄 user 消息，用亚毫秒级纯 TS 词元匹配召回最多 3 条相关
  事实（≤600 字符），以 `<recalled-memory data-only="true">` 附着在该 user 消息尾部。寒暄短句和
  已有召回块的消息会被跳过。
- 注入块只作为历史参考数据，并显式标注 `data-only`。

### 工具: memory

显式逃生舱；工具描述要求模型**仅在用户明确要求记住、忘掉或查看记忆时**调用。

| 操作       | 描述                 | 参数                                                                                                                                 |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `remember` | 保存一条精炼持久事实 | `text`（必填）、`scope`（默认 `project`，或 `global`）、`category`（`preference` \| `decision` \| `pitfall` \| `fact`，默认 `fact`） |
| `forget`   | 按 ID 或子串删除事实 | `id`（如 `g1` / `p3`）或 `query`；`scope` 可选                                                                                       |
| `list`     | 列出已存储的事实     | `scope`：`all`（默认）、`project` 或 `global`                                                                                        |

示例：

```json
{ "action": "remember", "text": "所有项目都用 PostgreSQL", "scope": "global" }
{ "action": "remember", "text": "API 端口是 5432", "scope": "project" }
{ "action": "forget", "id": "p3" }
{ "action": "list" }
```

## 安全性

- 每次写入都会检查常见明文密钥模式（私钥、GitHub token、`sk-*`、AWS/Google/Slack token、
  Bearer token、带密码的数据库连接串），命中会在写入 Markdown 和 git 历史之前被拒绝。
- 校验 projectId 防路径穿越；git 提交只暂存仓库内的变更文件。
- 观察者调用、后台 git 提交、队列任务失败都会隔离处理，绝不影响宿主会话。

## 仓库结构

本仓库是 pnpm monorepo，只包含一个包：发布到 npm 的插件。

```
opencode-memory/
├── apps/
│   └── plugin/         # @devcxl/opencode-memory（即本 README）
├── docs/
│   ├── architecture.md # v3 架构全景
│   ├── usage.md        # 配置与使用指南
│   ├── migration-v2.md # V1 → V2 迁移、降级与排查
│   ├── adr/            # 架构决策记录
│   └── dev/            # 架构流程、发布说明模板、回滚 runbook、RC 验收清单
└── package.json        # workspace 根（private）
```

## 文档

- [配置与使用指南](./docs/usage.md)
- [架构全景（v3）](./docs/architecture.md)
- [架构流程（local-only）](./docs/dev/architecture-flow.md)
- [迁移指南：V1 → V2](./docs/migration-v2.md)
- [RC 验收清单与安装 smoke 指南](./docs/dev/release-checklist.md)
- [ADR：OpenCode V2-only 2.0.0](./docs/adr/2026-11-15-opencode-v2-only.md)

## 许可证

MIT
