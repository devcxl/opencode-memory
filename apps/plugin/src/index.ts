import { Plugin } from "@opencode/plugin";
import { loadConfig } from "./config/runtime.js";
import { FactStore } from "./store/FactStore.js";
import { MemoryObserver } from "./observer/MemoryObserver.js";
import {
  ContextInjector,
  STATIC_MEMORY_INSTRUCTIONS,
} from "./recall/ContextInjector.js";
import { SessionProjectResolver } from "./session/SessionProjectResolver.js";
import { SessionContextCache } from "./session/SessionContextCache.js";
import { registerMemoryTool } from "./tool/registerMemoryTool.js";

/**
 * OpenCode V2 无感观察者记忆插件（v3.0）：
 * - 零重依赖（纯 TS，无 ONNX / Vectra 向量库，无 daily 流水账）
 * - 后台静默观察（`experimental.idle` + `compaction` 增量 ADD/UPDATE/DELETE/NOOP）
 * - 超低常驻 Token 注入 + 超限时 <1ms 溢出微召回，保护 KV Cache
 * - 极简逃生舱工具（仅 `remember` / `forget` / `list`，供用户显式指令调用）
 */
export function createMemoryPlugin() {
  return Plugin.define({
    id: "devcxl.opencode-memory",

    async setup(ctx) {
      const config = loadConfig(ctx.options as Record<string, unknown>);

      const store = new FactStore(config);
      const projects = new SessionProjectResolver(ctx);
      const contextCache = new SessionContextCache();
      const injector = new ContextInjector(store, config.limits);
      const observer = new MemoryObserver({
        ctx,
        store,
        projects,
        config: config.observer,
      });

      // 1. 极简逃生舱工具：仅响应用户显式“记住/忘掉/查看”指令
      await registerMemoryTool(ctx, {
        store,
        projects,
        onMutated: (sessionID) => {
          contextCache.invalidate(sessionID);
          injector.invalidateTurn(sessionID);
        },
      });

      // 2. 模型请求前：注入极简静态指令 + 会话冻结活事实，超限时按当前 user 消息做 <1ms 微召回
      await ctx.session.hook("context", async (event) => {
        observer.recordModel(event.sessionID, event.model);
        const projectId = await projects.resolve(event.sessionID);

        let snapshot;
        try {
          snapshot = contextCache.getOrBuild(event.sessionID, projectId, () =>
            injector.buildFrozenContext(projectId),
          );
        } catch (error) {
          console.error(
            "[opencode-memory] Failed to build memory context, falling back to static instructions:",
            error instanceof Error ? error.message : error,
          );
          event.system.push({
            type: "text",
            text: STATIC_MEMORY_INSTRUCTIONS,
          });
          return;
        }

        if (snapshot.instructions.trim()) {
          event.system.push({ type: "text", text: snapshot.instructions });
        }
        if (snapshot.memoryContext.trim()) {
          event.system.push({ type: "text", text: snapshot.memoryContext });
        }

        if (snapshot.overflowFacts.length > 0) {
          injector.attachOverflowRecall(event as any, snapshot.overflowFacts);
        }
      });

      // 3. 会话空闲时：后台静默异步提取增量事实（绝不阻塞用户）
      await ctx.session.hook("experimental.idle", (event) => {
        void observer.observeOnIdle(event.sessionID);
      });

      // 4. 压缩前：兜底提取即将被压缩的历史事实，并刷新会话快照
      await ctx.session.hook("compaction", async (event) => {
        observer.recordModel(event.sessionID, event.model);
        await observer.observeBeforeCompaction(event);
        contextCache.invalidate(event.sessionID);
        injector.invalidateTurn(event.sessionID);
      });

      // 5. 会话生命周期：项目映射与内存状态清理
      const controller = new AbortController();

      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({
            types: ["session.created", "session.deleted"] as const,
            signal: controller.signal,
          })) {
            if (event.type === "session.created") {
              await projects.setFromDirectory(
                event.data.sessionID,
                event.data.location.directory,
                event.data.subpath,
              );
            } else if (event.type === "session.deleted") {
              projects.delete(event.data.sessionID);
              contextCache.delete(event.data.sessionID);
              injector.invalidateTurn(event.data.sessionID);
              observer.deleteSession(event.data.sessionID);
            }
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          console.error(
            "[opencode-memory] Event subscription failed:",
            error instanceof Error ? error.message : error,
          );
        }
      })();

      return async () => {
        controller.abort();
        await store.flush();
        projects.clear();
        contextCache.clear();
        injector.clear();
        observer.clear();
      };
    },
  });
}

export default createMemoryPlugin();
