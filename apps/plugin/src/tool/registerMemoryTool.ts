import { z } from "zod";
import type { Plugin } from "@opencode/plugin";
import type { FactCategory, ListScope, MemoryScope } from "../types.js";
import type { FactStore } from "../store/FactStore.js";
import type { SessionProjectResolver } from "../session/SessionProjectResolver.js";
import { toErrorMessage } from "../utils/fs.js";
import { assertNoSecrets } from "../utils/secretGuard.js";

type PluginContext = Plugin.Context;

export const MemoryToolInput = z.object({
  action: z
    .enum(["remember", "forget", "list"])
    .describe(
      "remember: save a durable fact explicitly requested by the user; forget: remove a fact by id (e.g. 'p3'/'g1') or query; list: display stored facts.",
    ),
  text: z
    .string()
    .optional()
    .describe("Concise one-line fact to remember (required for remember)"),
  id: z
    .string()
    .optional()
    .describe("Exact fact ID to remove (e.g. 'p1' or 'g2', for forget)"),
  query: z
    .string()
    .optional()
    .describe(
      "Substring to match facts to remove when id is omitted (for forget)",
    ),
  scope: z
    .enum(["all", "project", "global"])
    .optional()
    .describe(
      "Scope: 'project' (current project, default for remember), 'global', or 'all' (default for list).",
    ),
  category: z
    .enum(["preference", "decision", "pitfall", "fact"])
    .optional()
    .describe("Fact category for remember (default: 'fact')"),
});

export type MemoryToolArgs = z.infer<typeof MemoryToolInput>;

export const MEMORY_TOOL_DESCRIPTION = [
  "Explicit user escape hatch for persistent memory.",
  "Memory is curated automatically in the background; ONLY call this tool when the user explicitly asks to remember, forget, or view stored memories.",
  "Actions: `remember` (save a concise fact), `forget` (delete by id like `p1`/`g2` or substring query), `list` (show stored facts).",
].join(" ");

export interface MemoryToolDependencies {
  store: FactStore;
  projects: SessionProjectResolver;
  onMutated?: (sessionID: string) => void;
}

function formatFactsForDisplay(
  label: string,
  facts: Array<{ id: string; category: string; text: string }>,
): string | null {
  if (facts.length === 0) return null;
  const lines = facts.map((f) => `- [${f.id}] (${f.category}) ${f.text}`);
  return `[${label}] (${facts.length}):\n${lines.join("\n")}`;
}

/**
 * 注册极简逃生舱 `memory` 工具（仅 3 个 action：remember / forget / list）。
 */
export async function registerMemoryTool(
  ctx: PluginContext,
  deps: MemoryToolDependencies,
): Promise<void> {
  await ctx.tool.transform((editor) => {
    editor.add({
      name: "memory",
      description: MEMORY_TOOL_DESCRIPTION,
      input: MemoryToolInput,
      async execute(args, context) {
        try {
          const content = await executeMemoryTool(
            args,
            context.sessionID,
            deps,
          );
          return { content };
        } catch (error) {
          return {
            content: toErrorMessage(error, "Memory tool execution failed"),
          };
        }
      },
    });
  });
}

async function executeMemoryTool(
  args: MemoryToolArgs,
  sessionID: string,
  deps: MemoryToolDependencies,
): Promise<string> {
  const { store, projects, onMutated } = deps;
  const projectId = await projects.resolve(sessionID);

  if (args.action === "remember" && args.scope === "all") {
    return "Error: scope 'all' is not valid for remember; use 'project' or 'global'.";
  }
  if (args.action === "list" && args.scope === "project" && !projectId) {
    return "Error: no project detected for this session; list with scope 'global' or 'all'.";
  }
  if (args.action === "forget" && args.scope === "project" && !projectId) {
    return "Error: no project detected for this session; forget with scope 'global' or omit scope.";
  }

  switch (args.action) {
    case "remember": {
      if (!args.text?.trim()) {
        return "Error: text is required for remember action.";
      }
      assertNoSecrets(args.text);

      const targetScope: MemoryScope =
        args.scope === "global" || !projectId ? "global" : "project";
      const category: FactCategory = args.category ?? "fact";

      const res = await store.applyOperations(targetScope, projectId, [
        { op: "add", scope: targetScope, category, text: args.text },
      ]);

      const scopeTag =
        targetScope === "project" && projectId
          ? `project/${projectId}`
          : "global";

      if (res.added.length > 0) {
        onMutated?.(sessionID);
        const f = res.added[0];
        return `[${scopeTag}] Remembered [${f.id}] (${f.category}): ${f.text}`;
      }

      const reason = res.skipped[0]?.reason ?? "skipped";
      return `[${scopeTag}] Not added (${reason}).`;
    }

    case "forget": {
      const rawId = args.id?.trim().toLowerCase();
      const rawQuery = args.query?.trim();
      if (!rawId && !rawQuery) {
        return "Error: id (e.g. 'p1'/'g1') or query is required for forget action.";
      }
      if (rawId && !/^[gp]\d+$/.test(rawId)) {
        return "Error: id must look like 'g1' (global) or 'p3' (project).";
      }
      if (rawId?.startsWith("p") && !projectId) {
        return "Error: project fact id requires a project context; no project detected for this session.";
      }

      const deleted: string[] = [];

      if (rawId) {
        const scopesToTry: MemoryScope[] = rawId.startsWith("g")
          ? ["global"]
          : ["project"];

        for (const s of scopesToTry) {
          const res = await store.applyOperations(s, projectId, [
            { op: "delete", scope: s, id: rawId },
          ]);
          deleted.push(...res.deleted);
        }
      } else if (rawQuery) {
        const scopesToSearch: MemoryScope[] =
          args.scope === "global"
            ? ["global"]
            : args.scope === "project"
              ? ["project"]
              : projectId
                ? ["project", "global"]
                : ["global"];

        for (const s of scopesToSearch) {
          const matches = store.findFactsByQuery(s, projectId, rawQuery);
          if (matches.length === 0) continue;
          const res = await store.applyOperations(
            s,
            projectId,
            matches.map((m) => ({ op: "delete", scope: s, id: m.id })),
          );
          deleted.push(...res.deleted);
        }
      }

      if (deleted.length === 0) {
        return "No matching memory facts found to forget.";
      }
      onMutated?.(sessionID);
      return `Forgot ${deleted.length} memory fact(s): ${deleted.join(", ")}.`;
    }

    case "list": {
      const listScope: ListScope = args.scope ?? "all";
      const sections: string[] = [];

      if (projectId && listScope !== "global") {
        const projDoc = store.readDocument("project", projectId);
        const block = formatFactsForDisplay(
          `project/${projectId}`,
          projDoc.facts,
        );
        if (block) sections.push(block);
      }

      if (listScope !== "project" || !projectId) {
        const globalDoc = store.readDocument("global", null);
        const block = formatFactsForDisplay("global", globalDoc.facts);
        if (block) sections.push(block);
      }

      if (sections.length === 0) {
        return "No stored memory facts yet.";
      }
      return sections.join("\n\n");
    }
  }
}
