import * as fs from "node:fs";
import * as path from "node:path";
import type {
  ApplyOperationsResult,
  FactCategory,
  FactDocument,
  FactOperation,
  MemoryConfig,
  MemoryFact,
  MemoryScope,
} from "../types.js";
import { atomicWrite } from "../utils/atomicWrite.js";
import { KeyedAsyncMutex } from "../utils/asyncMutex.js";
import { BackgroundSyncQueue } from "../utils/backgroundQueue.js";
import { ensureDir, readFileSafe } from "../utils/fs.js";
import { gitCommit } from "../utils/git.js";
import { validateProjectId } from "../utils/projectId.js";
import { detectSecret } from "../utils/secretGuard.js";
import { textJaccardSimilarity, tokenizeText } from "../utils/textMatch.js";

const MAX_FACT_TEXT_CHARS = 200;
const DUPLICATE_JACCARD_THRESHOLD = 0.8;
const MIN_DEDUP_TOKENS = 4;

const CATEGORY_ORDER: FactCategory[] = [
  "preference",
  "decision",
  "pitfall",
  "fact",
];

const CATEGORY_HEADINGS: Record<FactCategory, string> = {
  preference: "Preferences",
  decision: "Decisions",
  pitfall: "Pitfalls",
  fact: "Facts",
};

const HEADING_TO_CATEGORY: Record<string, FactCategory> = {
  preferences: "preference",
  preference: "preference",
  decisions: "decision",
  decision: "decision",
  pitfalls: "pitfall",
  pitfall: "pitfall",
  facts: "fact",
  fact: "fact",
};

const FACT_LINE_REGEX = /^-\s+\[([gp]\d+)\]\s+(.+)$/i;
const NEXT_ID_COMMENT_REGEX = /^<!--\s*next-id:\s*(\d+)\s*-->$/i;
const TIMESTAMP_COMMENT_REGEX =
  /^<!--\s*\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?(?:\s*\|\s*origin:\s*(owner|agent|external))?\s*-->$/;

function normalizeFactText(raw: string): string {
  const compact = raw
    .replace(/\r?\n/g, " ")
    .replace(/^[-*+]\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (compact.length <= MAX_FACT_TEXT_CHARS) return compact;
  return `${compact.slice(0, MAX_FACT_TEXT_CHARS - 3).trimEnd()}...`;
}

function isDuplicateFact(
  existing: MemoryFact[],
  candidateText: string,
): boolean {
  const normCandidate = candidateText.toLowerCase();
  const candidateTokens = tokenizeText(candidateText);

  for (const item of existing) {
    const normExisting = item.text.toLowerCase();
    if (
      normExisting === normCandidate ||
      (normCandidate.length >= 16 && normExisting.includes(normCandidate))
    ) {
      return true;
    }
    if (
      candidateTokens.length >= MIN_DEDUP_TOKENS &&
      tokenizeText(item.text).length >= MIN_DEDUP_TOKENS &&
      textJaccardSimilarity(item.text, candidateText) >=
        DUPLICATE_JACCARD_THRESHOLD
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 解析 Markdown 活事实文档：
 * - 提取带短 ID 的结构化条目 `- [g1] ...` / `- [p1] ...`；
 * - 忽略历史 HTML 时间戳注释，跳过标记为 `origin: external` 的不信任旧块；
 * - 将人类手写或旧版 v2 的非结构化段落原样保留到 `legacyNotes`，防止静默丢失用户历史数据。
 */
export function parseFactDocument(
  raw: string,
  scope: MemoryScope,
  projectId?: string | null,
): FactDocument {
  const defaultTitle =
    scope === "project" && projectId
      ? `Project Memory (${projectId})`
      : "Global Memory";

  if (!raw.trim()) {
    return { title: defaultTitle, facts: [], legacyNotes: "" };
  }

  let title = defaultTitle;
  let currentCategory: FactCategory = "fact";
  let inLegacyNotes = false;
  let skippingExternalBlock = false;
  let nextId: number | undefined;
  const facts: MemoryFact[] = [];
  const legacyLines: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();

    const nextIdMatch = trimmed.match(NEXT_ID_COMMENT_REGEX);
    if (nextIdMatch) {
      const parsed = Number.parseInt(nextIdMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        nextId = Math.max(nextId ?? 0, parsed);
      }
      continue;
    }

    const tsMatch = trimmed.match(TIMESTAMP_COMMENT_REGEX);
    if (tsMatch) {
      skippingExternalBlock = tsMatch[1] === "external";
      continue;
    }

    if (skippingExternalBlock) {
      if (/^#{1,2}\s+/.test(trimmed)) {
        skippingExternalBlock = false;
      } else {
        continue;
      }
    }

    if (/^#\s+/.test(trimmed) && title === defaultTitle && facts.length === 0) {
      title = trimmed.replace(/^#\s+/, "").trim() || defaultTitle;
      continue;
    }

    const h2Match = trimmed.match(/^##\s+(.+)$/);
    if (h2Match) {
      const heading = h2Match[1].trim().toLowerCase();
      if (heading in HEADING_TO_CATEGORY) {
        currentCategory = HEADING_TO_CATEGORY[heading];
        inLegacyNotes = false;
        continue;
      }
      if (heading === "notes") {
        inLegacyNotes = true;
        continue;
      }
      // 旧版 MEMORY.md 的自定义标题原样归入 legacyNotes
      inLegacyNotes = true;
      legacyLines.push(line);
      continue;
    }

    if (!inLegacyNotes) {
      const factMatch = trimmed.match(FACT_LINE_REGEX);
      if (factMatch) {
        const id = factMatch[1].toLowerCase();
        const text = factMatch[2].trim();
        if (text) {
          facts.push({ id, category: currentCategory, text });
        }
        continue;
      }
    }

    if (trimmed || legacyLines.length > 0) {
      legacyLines.push(line);
    }
  }

  return {
    title,
    facts,
    legacyNotes: legacyLines.join("\n").trim(),
    ...(nextId !== undefined ? { nextId } : {}),
  };
}

/** 将 FactDocument 渲染为干净、紧凑、人类一眼可读的 Markdown */
export function renderFactDocument(doc: FactDocument): string {
  const sections: string[] = [];

  for (const category of CATEGORY_ORDER) {
    const items = doc.facts.filter((f) => f.category === category);
    if (items.length === 0) continue;
    const lines = items.map((item) => `- [${item.id}] ${item.text}`);
    sections.push(`## ${CATEGORY_HEADINGS[category]}\n${lines.join("\n")}`);
  }

  if (doc.legacyNotes.trim()) {
    sections.push(`## Notes\n${doc.legacyNotes.trim()}`);
  }

  const parts: string[] = [`# ${doc.title}`];
  if (doc.nextId !== undefined && doc.nextId > 0) {
    parts.push(`<!-- next-id: ${doc.nextId} -->`);
  }
  if (sections.length > 0) {
    parts.push(sections.join("\n\n"));
  }

  if (parts.length === 1) {
    return "";
  }

  return `${parts.join("\n\n")}\n`;
}

function computeMaxIdNumber(facts: MemoryFact[], prefix: "g" | "p"): number {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}(\\d+)$`, "i");
  for (const fact of facts) {
    const match = fact.id.match(regex);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum;
}

/**
 * 极简活事实表本地存储层：
 * - Markdown + Git 为唯一真实数据源（零 ONNX、零向量索引、零 daily 流水账）；
 * - 支持原子批量 ADD / UPDATE / DELETE、密钥拦截、近似去重与字符/条数硬预算。
 */
export class FactStore {
  private readonly fileLocks = new KeyedAsyncMutex();
  private readonly syncQueue: BackgroundSyncQueue;

  constructor(private readonly config: MemoryConfig) {
    this.syncQueue = new BackgroundSyncQueue((filePath, operation) =>
      this.commitInBackground(filePath, operation),
    );
  }

  getMemoryDir(): string {
    return this.config.memoryDir;
  }

  getGlobalPath(): string {
    return path.join(this.config.memoryDir, "MEMORY.md");
  }

  getLegacyUserPath(): string {
    return path.join(this.config.memoryDir, "USER.md");
  }

  getProjectPath(projectId: string): string {
    validateProjectId(projectId);
    return path.join(this.config.memoryDir, "projects", projectId, "MEMORY.md");
  }

  resolvePath(scope: MemoryScope, projectId?: string | null): string {
    if (scope === "project" && projectId) {
      return this.getProjectPath(projectId);
    }
    return this.getGlobalPath();
  }

  /** 读取指定作用域的活事实文档（文件不存在时返回空文档） */
  readDocument(scope: MemoryScope, projectId?: string | null): FactDocument {
    const effectiveScope: MemoryScope =
      scope === "project" && projectId ? "project" : "global";
    const filePath = this.resolvePath(effectiveScope, projectId);
    const raw = readFileSafe(filePath) ?? "";
    return parseFactDocument(raw, effectiveScope, projectId);
  }

  /**
   * 只读兼容老用户的 `USER.md`：若存在且包含实质非占位符内容则返回精简文本，
   * 否则返回空字符串。不再新写入 `USER.md`。
   */
  readLegacyUserProfile(): string {
    const raw = readFileSafe(this.getLegacyUserPath());
    if (!raw?.trim()) return "";
    const meaningfulLines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => {
        if (
          !line ||
          line.startsWith("#") ||
          TIMESTAMP_COMMENT_REGEX.test(line)
        ) {
          return false;
        }
        // 过滤旧初始化模板的占位符行，如 "- **Name**: (user's name)"
        const colonIdx = line.indexOf(":");
        if (colonIdx !== -1) {
          const val = line.slice(colonIdx + 1).trim();
          if (/^\([^)]*\)$/.test(val)) return false;
        }
        return true;
      });
    return meaningfulLines.join("\n").trim();
  }

  /**
   * 在文件互斥锁下对目标作用域执行原子批处理变更（先 delete → 再 update → 最后 add）。
   */
  async applyOperations(
    scope: MemoryScope,
    projectId: string | null,
    ops: ReadonlyArray<FactOperation>,
  ): Promise<ApplyOperationsResult> {
    const result: ApplyOperationsResult = {
      added: [],
      updated: [],
      deleted: [],
      skipped: [],
    };
    if (ops.length === 0) return result;

    const effectiveScope: MemoryScope =
      scope === "project" && projectId ? "project" : "global";
    const filePath = this.resolvePath(effectiveScope, projectId);
    const prefix: "g" | "p" = effectiveScope === "project" ? "p" : "g";
    const maxChars =
      effectiveScope === "project"
        ? this.config.limits.projectMaxChars
        : this.config.limits.globalMaxChars;
    const maxFacts =
      effectiveScope === "project"
        ? this.config.limits.projectMaxFacts
        : this.config.limits.globalMaxFacts;

    await this.fileLocks.withLock(filePath, async () => {
      ensureDir(this.config.memoryDir);
      const raw = readFileSafe(filePath) ?? "";
      const doc = parseFactDocument(raw, effectiveScope, projectId);
      // 历史最大编号取“持久化计数”与“当前存活 ID”中的较大值，保证跨批次不复用已删除 ID
      let nextIdNum = Math.max(
        doc.nextId ?? 0,
        computeMaxIdNumber(doc.facts, prefix),
      );
      let mutated = false;

      // 1. 先执行 delete，为后续 update / add 腾出预算空间
      for (const op of ops) {
        if (op.op !== "delete") continue;
        const targetId = op.id.trim().toLowerCase();
        const idx = doc.facts.findIndex((f) => f.id === targetId);
        if (idx === -1) {
          result.skipped.push({ reason: "not_found", id: targetId });
          continue;
        }
        doc.facts.splice(idx, 1);
        result.deleted.push(targetId);
        mutated = true;
      }

      // 2. 再执行 update（就地覆盖原 ID，不产生冲突副本）
      for (const op of ops) {
        if (op.op !== "update") continue;
        const targetId = op.id.trim().toLowerCase();
        const existing = doc.facts.find((f) => f.id === targetId);
        if (!existing) {
          result.skipped.push({ reason: "not_found", id: targetId });
          continue;
        }
        const normalized = normalizeFactText(op.text);
        if (!normalized) {
          result.skipped.push({ reason: "empty", id: targetId });
          continue;
        }
        const secret = detectSecret(normalized);
        if (secret) {
          result.skipped.push({
            reason: `secret:${secret}`,
            id: targetId,
          });
          continue;
        }
        const nextCategory = op.category ?? existing.category;
        if (
          existing.text === normalized &&
          existing.category === nextCategory
        ) {
          result.skipped.push({ reason: "unchanged", id: targetId });
          continue;
        }

        const prevText = existing.text;
        const prevCategory = existing.category;
        existing.text = normalized;
        existing.category = nextCategory;

        // 若更新导致超过字符预算（且比原文档更长），回滚本条更新
        const rendered = renderFactDocument(doc);
        if (rendered.length > maxChars && rendered.length > raw.length) {
          existing.text = prevText;
          existing.category = prevCategory;
          result.skipped.push({ reason: "over_char_budget", id: targetId });
          continue;
        }

        result.updated.push({ ...existing });
        mutated = true;
      }

      // 3. 最后执行 add（校验密钥、近似去重、条数与字符预算）
      for (const op of ops) {
        if (op.op !== "add") continue;
        const normalized = normalizeFactText(op.text);
        if (!normalized) {
          result.skipped.push({ reason: "empty" });
          continue;
        }
        const secret = detectSecret(normalized);
        if (secret) {
          result.skipped.push({ reason: `secret:${secret}`, text: normalized });
          continue;
        }
        if (isDuplicateFact(doc.facts, normalized)) {
          result.skipped.push({ reason: "duplicate", text: normalized });
          continue;
        }
        if (doc.facts.length >= maxFacts) {
          result.skipped.push({ reason: "over_fact_limit", text: normalized });
          continue;
        }

        const candidateIdNum = nextIdNum + 1;
        const newFact: MemoryFact = {
          id: `${prefix}${candidateIdNum}`,
          category: op.category ?? "fact",
          text: normalized,
        };
        doc.facts.push(newFact);

        const rendered = renderFactDocument({
          ...doc,
          nextId: candidateIdNum,
        });
        if (rendered.length > maxChars) {
          doc.facts.pop();
          result.skipped.push({ reason: "over_char_budget", text: normalized });
          continue;
        }

        nextIdNum = candidateIdNum;
        doc.nextId = candidateIdNum;
        result.added.push(newFact);
        mutated = true;
      }

      if (!mutated) return;

      const finalMarkdown = renderFactDocument(doc);
      if (finalMarkdown) {
        atomicWrite(filePath, finalMarkdown);
      } else if (fs.existsSync(filePath)) {
        // 全部条目被删空且无 legacyNotes 时写空串保留路径干净
        atomicWrite(filePath, "");
      }

      const summaryParts: string[] = [];
      if (result.added.length > 0) summaryParts.push(`+${result.added.length}`);
      if (result.updated.length > 0)
        summaryParts.push(`~${result.updated.length}`);
      if (result.deleted.length > 0)
        summaryParts.push(`-${result.deleted.length}`);
      const opLabel = `memory(${effectiveScope}): ${summaryParts.join(" ")}`;
      this.syncQueue.enqueue(filePath, opLabel);
    });

    return result;
  }

  /** 按关键词在指定作用域内查找匹配的事实（供 `forget` 工具按关键词删除用） */
  findFactsByQuery(
    scope: MemoryScope,
    projectId: string | null,
    query: string,
  ): MemoryFact[] {
    const doc = this.readDocument(scope, projectId);
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return doc.facts.filter((f) => f.text.toLowerCase().includes(needle));
  }

  async flush(): Promise<void> {
    await this.syncQueue.flush();
  }

  private async commitInBackground(
    filePath: string,
    operation: string,
  ): Promise<void> {
    try {
      await gitCommit(operation, filePath, this.config.memoryDir);
    } catch (err) {
      console.error(
        `[opencode-memory] Background git commit failed for ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
