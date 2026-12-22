import type { FactCategory, FactOperation, MemoryScope } from "../types.js";

const VALID_CATEGORIES = new Set<FactCategory>([
  "preference",
  "decision",
  "pitfall",
  "fact",
]);

/**
 * 容错解析观察者返回的 JSON 操作指令（支持剥离 Markdown code fence）。
 * 返回经过严格字段校验的 FactOperation 列表。
 */
export function parseObserverOperations(rawText: string): FactOperation[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced.slice(firstBrace, lastBrace + 1));
  } catch {
    return [];
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as any).ops)
  ) {
    return [];
  }

  const ops: FactOperation[] = [];
  for (const rawOp of (parsed as { ops: unknown[] }).ops) {
    if (!rawOp || typeof rawOp !== "object") continue;
    const item = rawOp as Record<string, unknown>;
    const op = item.op;
    const scope: MemoryScope = item.scope === "global" ? "global" : "project";
    const category =
      typeof item.category === "string" &&
      VALID_CATEGORIES.has(item.category.toLowerCase() as FactCategory)
        ? (item.category.toLowerCase() as FactCategory)
        : undefined;

    if (op === "add" && typeof item.text === "string" && item.text.trim()) {
      ops.push({
        op: "add",
        scope,
        category: category ?? "fact",
        text: item.text.trim(),
      });
    } else if (
      op === "update" &&
      typeof item.id === "string" &&
      item.id.trim() &&
      typeof item.text === "string" &&
      item.text.trim()
    ) {
      ops.push({
        op: "update",
        scope,
        id: item.id.trim().toLowerCase(),
        ...(category ? { category } : {}),
        text: item.text.trim(),
      });
    } else if (
      op === "delete" &&
      typeof item.id === "string" &&
      item.id.trim()
    ) {
      ops.push({
        op: "delete",
        scope,
        id: item.id.trim().toLowerCase(),
      });
    }
  }

  return ops;
}

export function buildObserverPrompt(params: {
  projectId: string | null;
  globalFacts: Array<{ id: string; category: string; text: string }>;
  projectFacts: Array<{ id: string; category: string; text: string }>;
  digest: string;
}): string {
  const formatList = (
    items: Array<{ id: string; category: string; text: string }>,
  ) =>
    items.length > 0
      ? items.map((f) => `- [${f.id}] (${f.category}) ${f.text}`).join("\n")
      : "(empty)";

  return [
    "You are a silent background memory curator for a coding agent.",
    "Inspect the new conversation excerpt and decide whether to ADD, UPDATE, or DELETE durable facts in memory.",
    "",
    "Strict inclusion criteria (default to NOOP / empty ops):",
    "- ONLY keep high-signal, durable knowledge that will still matter in future sessions:",
    "  1. `preference`: explicit user coding style, communication, workflow, or tool preferences",
    "  2. `decision`: agreed architectural, stack, or convention decisions",
    "  3. `pitfall`: non-obvious bugs, root causes, environment quirks, or workarounds",
    "  4. `fact`: stable project/environment constraints not obvious from reading files",
    "- DO NOT record routine code edits, temporary task progress, greetings, raw logs, or facts easily read from source code or git.",
    "- NEVER store API keys, tokens, passwords, private keys, or connection strings with secrets.",
    "- If a new decision supersedes or contradicts an existing fact, emit `update` with that exact `id` instead of adding a duplicate.",
    "- If an existing fact is clearly obsolete or retracted, emit `delete` with its `id`.",
    "- Keep every fact concise (one single line, <= 200 chars, matching the user's language).",
    params.projectId
      ? `- Use scope "project" for notes specific to \`${params.projectId}\`, and scope "global" for cross-project user preferences.`
      : '- No project is detected; use scope "global" for all ops.',
    "",
    "Existing global facts:",
    formatList(params.globalFacts),
    ...(params.projectId
      ? [
          "",
          `Existing project facts (${params.projectId}):`,
          formatList(params.projectFacts),
        ]
      : []),
    "",
    "New conversation excerpt:",
    params.digest,
    "",
    "Respond with STRICT JSON ONLY (no prose):",
    '{"ops": [{"op": "add"|"update"|"delete", "scope": "project"|"global", "id": "p1", "category": "preference"|"decision"|"pitfall"|"fact", "text": "..."}]}',
    'If nothing deserves to be added, updated, or deleted, respond with: {"ops": []}',
  ].join("\n");
}
