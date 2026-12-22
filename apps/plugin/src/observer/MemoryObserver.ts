import * as crypto from "node:crypto";
import type { Plugin } from "@opencode/plugin";
import type { ObserverConfig, ObserverModelRef } from "../types.js";
import type { FactStore } from "../store/FactStore.js";
import type { SessionProjectResolver } from "../session/SessionProjectResolver.js";
import { KeyedAsyncMutex } from "../utils/asyncMutex.js";
import { debugLog } from "../utils/debugLog.js";
import {
  extractRequestMessagesDigest,
  extractSessionMessagesDigest,
} from "./digest.js";
import { buildObserverPrompt, parseObserverOperations } from "./operations.js";

type PluginContext = Plugin.Context;

interface SessionObserverState {
  lastObservedMessageId?: string;
  lastCompactionSignature?: string;
  lastObservedAt: number;
  lastKnownModel?: ObserverModelRef;
}

export interface MemoryObserverDependencies {
  ctx: PluginContext;
  store: FactStore;
  projects: SessionProjectResolver;
  config: ObserverConfig;
  now?: () => number;
}
async function generateWithTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  controller: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Observer timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([task, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 完全无感的后台记忆观察者：
 * - 监听 `experimental.idle`（后台异步，不阻塞用户）与 `compaction`（压缩前兜底）；
 * - 自动跳过 subagent 子会话、维护消息游标与冷却节流；
 * - 无状态调用 `ctx.experimental.generate.text` 执行语义级 ADD/UPDATE/DELETE/NOOP。
 */
export class MemoryObserver {
  private readonly states = new Map<string, SessionObserverState>();
  private readonly idleInFlight = new Set<string>();
  private readonly sessionLocks = new KeyedAsyncMutex();
  private readonly now: () => number;

  constructor(private readonly deps: MemoryObserverDependencies) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** 记录会话最近使用的模型（作为未配置 observer.model 时的默认回退） */
  recordModel(sessionID: string, model?: ObserverModelRef | null): void {
    if (!model?.providerID || !model?.id) return;
    const state = this.getState(sessionID);
    state.lastKnownModel = {
      providerID: model.providerID,
      id: model.id,
      ...(model.variant ? { variant: model.variant } : {}),
    };
  }

  /**
   * 在 `experimental.idle` 钩子中触发后台增量观察。
   * 始终静默容错，绝不抛出未捕获异常影响宿主会话。
   */
  async observeOnIdle(sessionID: string): Promise<boolean> {
    if (!this.deps.config.enabled) {
      debugLog(`observer skip: disabled (idle session=${sessionID})`);
      return false;
    }
    if (this.idleInFlight.has(sessionID)) {
      debugLog(`observer skip: idle_in_flight (session=${sessionID})`);
      return false;
    }

    const generateText = this.deps.ctx.experimental?.generate?.text;
    if (typeof generateText !== "function") {
      debugLog("observer skip: generate_text_unavailable");
      return false;
    }

    const state = this.getState(sessionID);
    const currentMs = this.now();
    if (
      state.lastObservedAt > 0 &&
      currentMs - state.lastObservedAt < this.deps.config.cooldownMs
    ) {
      debugLog(`observer skip: cooldown (session=${sessionID})`);
      return false;
    }

    this.idleInFlight.add(sessionID);
    try {
      // 跳过 subagent 子会话，仅观察用户主会话
      const sessionInfo = await this.safeGetSessionInfo(sessionID);
      if (sessionInfo?.parentID) {
        debugLog(`observer skip: subagent (session=${sessionID})`);
        return false;
      }

      const sessionContextFn = this.deps.ctx.session?.context;
      if (typeof sessionContextFn !== "function") {
        debugLog("observer skip: session_context_unavailable");
        return false;
      }

      const messages = await sessionContextFn({ sessionID });
      if (!Array.isArray(messages) || messages.length === 0) {
        debugLog(`observer skip: no_messages (session=${sessionID})`);
        return false;
      }

      const { digest, lastMessageId, hasErrorSignal, latestModel } =
        extractSessionMessagesDigest(messages, state.lastObservedMessageId);

      // 无实质新增内容：仅推进游标，0 LLM 成本跳过
      if (
        !digest ||
        (digest.length < this.deps.config.minDigestChars && !hasErrorSignal)
      ) {
        debugLog(
          `observer skip: digest_too_short (session=${sessionID} chars=${digest.length})`,
        );
        if (lastMessageId) state.lastObservedMessageId = lastMessageId;
        return false;
      }

      const model =
        this.deps.config.model ??
        latestModel ??
        sessionInfo?.model ??
        state.lastKnownModel;

      return await this.sessionLocks.withLock(sessionID, async () => {
        const changed = await this.extractAndApply(sessionID, digest, model);
        if (lastMessageId) state.lastObservedMessageId = lastMessageId;
        state.lastObservedAt = this.now();
        return changed;
      });
    } catch (error) {
      debugLog(
        `observer idle failed (session=${sessionID}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    } finally {
      this.idleInFlight.delete(sessionID);
    }
  }

  /**
   * 在 `compaction` 钩子中同步兜底观察（无视冷却，避免即将被压缩的历史丢失关键事实）。
   */
  async observeBeforeCompaction(event: {
    sessionID: string;
    model?: ObserverModelRef;
    messages?: ReadonlyArray<any>;
  }): Promise<boolean> {
    if (!this.deps.config.enabled) {
      debugLog(
        `observer skip: disabled (compaction session=${event.sessionID})`,
      );
      return false;
    }

    const generateText = this.deps.ctx.experimental?.generate?.text;
    if (typeof generateText !== "function") {
      debugLog("observer skip: generate_text_unavailable (compaction)");
      return false;
    }

    const { digest, hasErrorSignal } = extractRequestMessagesDigest(
      event.messages ?? [],
    );
    if (
      !digest ||
      (digest.length < this.deps.config.minDigestChars && !hasErrorSignal)
    ) {
      debugLog(
        `observer skip: digest_too_short (compaction session=${event.sessionID} chars=${digest.length})`,
      );
      return false;
    }

    const signature = crypto
      .createHash("sha256")
      .update(`${event.messages?.length ?? 0}:${digest}`)
      .digest("hex")
      .slice(0, 16);

    const state = this.getState(event.sessionID);
    if (state.lastCompactionSignature === signature) {
      debugLog(
        `observer skip: duplicate_compaction (session=${event.sessionID})`,
      );
      return false;
    }

    // 与 idle 共用会话锁：等待进行中的观察结束后再用压缩快照兜底，绝不直接放弃
    try {
      return await this.sessionLocks.withLock(event.sessionID, async () => {
        if (state.lastCompactionSignature === signature) {
          debugLog(
            `observer skip: duplicate_compaction (session=${event.sessionID})`,
          );
          return false;
        }

        const sessionInfo = await this.safeGetSessionInfo(event.sessionID);
        if (sessionInfo?.parentID) {
          debugLog(`observer skip: subagent (session=${event.sessionID})`);
          return false;
        }

        const model =
          this.deps.config.model ??
          event.model ??
          sessionInfo?.model ??
          state.lastKnownModel;

        const changed = await this.extractAndApply(
          event.sessionID,
          digest,
          model,
        );
        state.lastCompactionSignature = signature;
        state.lastObservedAt = this.now();
        return changed;
      });
    } catch (error) {
      debugLog(
        `observer compaction failed (session=${event.sessionID}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  deleteSession(sessionID: string): void {
    this.states.delete(sessionID);
  }

  clear(): void {
    this.states.clear();
  }

  private getState(sessionID: string): SessionObserverState {
    let state = this.states.get(sessionID);
    if (!state) {
      state = { lastObservedAt: 0 };
      this.states.set(sessionID, state);
    }
    return state;
  }

  private async safeGetSessionInfo(sessionID: string): Promise<{
    parentID?: string;
    model?: ObserverModelRef;
  } | null> {
    try {
      const info = await this.deps.ctx.session.get({ sessionID });
      return info as { parentID?: string; model?: ObserverModelRef };
    } catch {
      return null;
    }
  }

  private async extractAndApply(
    sessionID: string,
    digest: string,
    model?: ObserverModelRef,
  ): Promise<boolean> {
    const projectId = await this.deps.projects.resolve(sessionID);
    const globalDoc = this.deps.store.readDocument("global", null);
    const projectDoc = projectId
      ? this.deps.store.readDocument("project", projectId)
      : null;

    const prompt = buildObserverPrompt({
      projectId,
      globalFacts: globalDoc.facts,
      projectFacts: projectDoc?.facts ?? [],
      digest,
    });

    const controller = new AbortController();
    const generateText = this.deps.ctx.experimental.generate.text;
    const response = await generateWithTimeout(
      generateText({ prompt, model }, { signal: controller.signal }),
      this.deps.config.timeoutMs,
      controller,
    );

    const ops = parseObserverOperations(response?.text ?? "");
    if (ops.length === 0) {
      debugLog(`observer no_ops (session=${sessionID})`);
      return false;
    }

    const globalOps = ops.filter((op) => op.scope === "global" || !projectId);
    const projectOps = projectId
      ? ops.filter((op) => op.scope === "project")
      : [];

    let changed = false;
    const summary: string[] = [];

    if (globalOps.length > 0) {
      const res = await this.deps.store.applyOperations(
        "global",
        null,
        globalOps,
      );
      if (
        res.added.length > 0 ||
        res.updated.length > 0 ||
        res.deleted.length > 0
      ) {
        changed = true;
        summary.push(
          `global +${res.added.length} ~${res.updated.length} -${res.deleted.length}`,
        );
      }
    }

    if (projectId && projectOps.length > 0) {
      const res = await this.deps.store.applyOperations(
        "project",
        projectId,
        projectOps,
      );
      if (
        res.added.length > 0 ||
        res.updated.length > 0 ||
        res.deleted.length > 0
      ) {
        changed = true;
        summary.push(
          `project +${res.added.length} ~${res.updated.length} -${res.deleted.length}`,
        );
      }
    }

    debugLog(
      `observer applied (session=${sessionID}): ${summary.join(", ") || "no_changes"}`,
    );

    return changed;
  }
}
