import type { OverflowFact } from "../recall/ContextInjector.js";

/** 会话级冻结注入快照 */
export interface CachedContextSnapshot {
  projectId: string | null;
  instructions: string;
  memoryContext: string;
  overflowFacts: OverflowFact[];
}

/**
 * 按 sessionID 缓存静态指令、冻结活事实正文与溢出池。
 * 会话内连续请求复用同一快照以保持 System Prompt 前缀字节 100% 稳定，
 * 仅在用户显式 remember/forget 或触发 compaction 时刷新。
 */
export class SessionContextCache {
  private readonly cache = new Map<string, CachedContextSnapshot>();

  getOrBuild(
    sessionID: string,
    projectId: string | null,
    builder: () => Omit<CachedContextSnapshot, "projectId">,
  ): CachedContextSnapshot {
    const existing = this.cache.get(sessionID);
    if (existing && existing.projectId === projectId) {
      return existing;
    }

    const built = builder();
    const snapshot: CachedContextSnapshot = {
      projectId,
      ...built,
    };
    this.cache.set(sessionID, snapshot);
    return snapshot;
  }

  invalidate(sessionID: string): void {
    this.cache.delete(sessionID);
  }

  delete(sessionID: string): void {
    this.cache.delete(sessionID);
  }

  clear(): void {
    this.cache.clear();
  }

  has(sessionID: string): boolean {
    return this.cache.has(sessionID);
  }
}
