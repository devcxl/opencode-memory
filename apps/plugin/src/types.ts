/** 活事实记忆作用域 */
export type MemoryScope = "global" | "project";

/** 列表/查询作用域 */
export type ListScope = "all" | "global" | "project";

/** 活事实的 4 个固定分区 */
export type FactCategory = "preference" | "decision" | "pitfall" | "fact";

/** 单条精炼活事实 */
export interface MemoryFact {
  /** 短稳定 ID：全局 g1..gN，项目 p1..pN */
  id: string;
  category: FactCategory;
  text: string;
}

/** 活事实文档的内存表示（保留人类手写/旧版非结构化兼容段，绝不静默丢数据） */
export interface FactDocument {
  title: string;
  facts: MemoryFact[];
  /** 旧版 MEMORY.md 或人类手写的不带短 ID 段落，原样保留 */
  legacyNotes: string;
  /** 单调递增的历史最大编号，用于避免跨批次复用已删除的短 ID */
  nextId?: number;
}

/** 观察者或用户工具发起的原子事实变更操作 */
export type FactOperation =
  | {
      op: "add";
      scope: MemoryScope;
      category?: FactCategory;
      text: string;
    }
  | {
      op: "update";
      scope: MemoryScope;
      id: string;
      category?: FactCategory;
      text: string;
    }
  | {
      op: "delete";
      scope: MemoryScope;
      id: string;
    };

/** 单次批量变更结果统计 */
export interface ApplyOperationsResult {
  added: MemoryFact[];
  updated: MemoryFact[];
  deleted: string[];
  skipped: Array<{ reason: string; text?: string; id?: string }>;
}

/** 后台观察者可选模型引用 */
export interface ObserverModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

/** 后台静默观察者配置 */
export interface ObserverConfig {
  enabled: boolean;
  cooldownMs: number;
  minDigestChars: number;
  timeoutMs: number;
  model?: ObserverModelRef;
}

/** 活事实表与常驻注入预算配置 */
export interface MemoryLimits {
  globalMaxChars: number;
  globalMaxFacts: number;
  projectMaxChars: number;
  projectMaxFacts: number;
  alwaysOnMaxChars: number;
}

/** 插件运行时配置 */
export interface MemoryConfig {
  memoryDir: string;
  limits: MemoryLimits;
  observer: ObserverConfig;
}
