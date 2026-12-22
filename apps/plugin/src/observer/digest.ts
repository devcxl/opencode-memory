import type { ObserverModelRef } from "../types.js";
import { redactSecrets } from "../utils/secretGuard.js";

const MAX_DIGEST_CHARS = 6000;
const MAX_TOOL_PART_CHARS = 140;

function summarizeValue(value: unknown, maxChars: number): string {
  if (value === undefined || value === null) return "";
  let raw: string;
  if (typeof value === "string") {
    raw = value;
  } else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = String(value);
    }
  }
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  return compact.length > maxChars
    ? `${compact.slice(0, maxChars - 3)}...`
    : compact;
}

function stripInjectedRecallBlocks(text: string): string {
  return text
    .replace(/<recalled-memory[\s\S]*?<\/recalled-memory>/g, "")
    .trim();
}

/**
 * 从 `ctx.session.context({ sessionID })` 返回的 `SessionMessageInfo[]` 中提取增量对话摘要。
 * 只处理 `afterMessageId` 之后的新消息，跳过冗余 reasoning 与大段成功 stdout，
 * 保留用户话语、助手结论、精简工具错误与修改文件列表。
 */
export function extractSessionMessagesDigest(
  messages: ReadonlyArray<any>,
  afterMessageId?: string,
  maxChars: number = MAX_DIGEST_CHARS,
): {
  digest: string;
  lastMessageId?: string;
  hasErrorSignal: boolean;
  latestModel?: ObserverModelRef;
} {
  let startIdx = 0;
  if (afterMessageId) {
    const idx = messages.findIndex((m) => m?.id === afterMessageId);
    if (idx !== -1) {
      startIdx = idx + 1;
    }
  }

  const slice = messages.slice(startIdx);
  if (slice.length === 0) {
    return {
      digest: "",
      lastMessageId: afterMessageId,
      hasErrorSignal: false,
    };
  }

  const turns: string[] = [];
  let hasErrorSignal = false;
  let latestModel: ObserverModelRef | undefined;
  let lastMessageId = afterMessageId;

  for (const msg of slice) {
    if (typeof msg?.id === "string") {
      lastMessageId = msg.id;
    }
    if (msg?.type === "user" && typeof msg.text === "string") {
      const cleaned = stripInjectedRecallBlocks(msg.text);
      if (cleaned) {
        turns.push(`[user]: ${cleaned}`);
      }
      continue;
    }

    if (msg?.type === "assistant") {
      if (
        msg.model &&
        typeof msg.model.providerID === "string" &&
        typeof msg.model.id === "string"
      ) {
        latestModel = {
          providerID: msg.model.providerID,
          id: msg.model.id,
          ...(typeof msg.model.variant === "string"
            ? { variant: msg.model.variant }
            : {}),
        };
      }

      const parts: string[] = [];
      if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part?.type === "text" && typeof part.text === "string") {
            const trimmed = part.text.trim();
            if (trimmed) parts.push(trimmed);
          } else if (part?.type === "tool" && typeof part.tool === "string") {
            const state = part.state;
            if (state?.status === "error") {
              hasErrorSignal = true;
              const err = summarizeValue(state.error, MAX_TOOL_PART_CHARS);
              parts.push(`[tool-error ${part.tool}]: ${err}`);
            }
          }
        }
      }

      if (Array.isArray(msg.snapshot?.files) && msg.snapshot.files.length > 0) {
        const files = msg.snapshot.files.slice(0, 8).join(", ");
        parts.push(`[modified files]: ${files}`);
      }

      if (parts.length > 0) {
        turns.push(`[assistant]: ${parts.join("\n")}`);
      }
    }
  }

  return {
    digest: redactSecrets(trimTurnsToBudget(turns, maxChars)),
    lastMessageId,
    hasErrorSignal,
    latestModel,
  };
}

/**
 * 从 `compaction` 钩子的 `event.messages` 提取精简对话摘要（兼容请求消息格式）。
 */
export function extractRequestMessagesDigest(
  messages: ReadonlyArray<any>,
  maxChars: number = MAX_DIGEST_CHARS,
): { digest: string; hasErrorSignal: boolean } {
  const turns: string[] = [];
  let hasErrorSignal = false;

  for (const msg of messages) {
    if (
      msg?.role !== "user" &&
      msg?.role !== "assistant" &&
      msg?.role !== "tool"
    ) {
      continue;
    }

    const segments: string[] = [];
    if (typeof msg.content === "string") {
      const cleaned = stripInjectedRecallBlocks(msg.content);
      if (cleaned) segments.push(cleaned);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part?.type === "text" && typeof part.text === "string") {
          const cleaned = stripInjectedRecallBlocks(part.text);
          if (cleaned) segments.push(cleaned);
        } else if (
          part?.type === "tool-call" &&
          typeof part.name === "string"
        ) {
          const args = summarizeValue(part.input, MAX_TOOL_PART_CHARS);
          segments.push(
            args
              ? `[tool-call ${part.name}]: ${args}`
              : `[tool-call ${part.name}]`,
          );
        } else if (part?.type === "tool-result") {
          const err = summarizeValue(part.error, MAX_TOOL_PART_CHARS);
          if (err) {
            hasErrorSignal = true;
            segments.push(`[tool-error]: ${err}`);
          } else {
            const out = summarizeValue(
              part.output ?? part.result,
              MAX_TOOL_PART_CHARS,
            );
            if (out && /error|fail|exception|denied|enoent/i.test(out)) {
              hasErrorSignal = true;
              segments.push(`[tool-result]: ${out}`);
            }
          }
        }
      }
    }

    if (segments.length > 0) {
      turns.push(`[${msg.role}]: ${segments.join("\n")}`);
    }
  }

  return {
    digest: redactSecrets(trimTurnsToBudget(turns, maxChars)),
    hasErrorSignal,
  };
}

function trimTurnsToBudget(turns: string[], maxChars: number): string {
  if (turns.length === 0) return "";
  const selected: string[] = [];
  let total = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    const remaining = maxChars - total;
    if (remaining <= 0) break;
    if (turn.length <= remaining) {
      selected.unshift(turn);
      total += turn.length + 2;
      continue;
    }
    // 单个超长 turn（如长 user 消息）按剩余预算截断保留，而不是整段丢弃
    const clipped =
      remaining > 3
        ? `${turn.slice(0, remaining - 3)}...`
        : turn.slice(0, remaining);
    selected.unshift(clipped);
    total += clipped.length + 2;
    break;
  }
  return selected.join("\n\n").slice(-maxChars);
}
