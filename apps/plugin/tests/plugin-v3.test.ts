import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import MemoryPlugin from "../src/index.js";
import { createV2Harness } from "./support/v2-plugin-harness.js";
import { withTempHome } from "./support/temp-home.js";

test("v3 plugin definition registers slim escape-hatch memory tool without heavy dependencies", async () => {
  expect(MemoryPlugin.id).toBe("devcxl.opencode-memory");
  await withTempHome(async () => {
    const harness = await createV2Harness(MemoryPlugin, { options: {} });
    const tool = harness.memoryTool();
    expect(tool).toBeDefined();
    expect(tool.description).toContain("escape hatch");
    await harness.cleanup();
  });
});

test("escape-hatch tool remember / list / forget updates live facts and invalidates current session snapshot", async () => {
  await withTempHome(async () => {
    const harness = await createV2Harness(MemoryPlugin, { options: {} });

    const before = await harness.buildSystem("s1");
    expect(before).toContain("## Memory");
    expect(before).not.toContain("Remembered fact");

    // 显式 remember 立即落盘并刷新本会话快照
    const addOut = await harness.executeMemory(
      {
        action: "remember",
        text: "Always prefer strict TypeScript checks.",
        category: "preference",
        scope: "global",
      },
      "s1",
    );
    expect(addOut).toContain("Remembered [g1]");

    const afterAdd = await harness.buildSystem("s1");
    expect(afterAdd).toContain("Always prefer strict TypeScript checks.");

    // list 展示当前活事实
    const listOut = await harness.executeMemory({ action: "list" }, "s1");
    expect(listOut).toContain("[g1]");
    expect(listOut).toContain("Always prefer strict TypeScript checks.");

    // 密钥被拦截
    const secretOut = await harness.executeMemory(
      {
        action: "remember",
        text: "API key sk-live-1234567890abcdefghij123456",
        scope: "global",
      },
      "s1",
    );
    expect(secretOut).toContain("potential secret");

    // forget 按 ID 删除并立即刷新快照
    const delOut = await harness.executeMemory(
      { action: "forget", id: "g1" },
      "s1",
    );
    expect(delOut).toContain("Forgot 1 memory fact(s): g1");

    const afterDel = await harness.buildSystem("s1");
    expect(afterDel).not.toContain("Always prefer strict TypeScript checks.");

    await harness.cleanup();
  });
});

test("silent idle observer persists facts in background without breaking current session KV cache, and new session immediately uses them", async () => {
  await withTempHome(async (memoryDir) => {
    const harness = await createV2Harness(MemoryPlugin, {
      options: {
        observer: { enabled: true, cooldownMs: 0, minDigestChars: 40 },
      },
      sessionMessages: [
        {
          id: "m1",
          type: "user",
          text: "Remember our team rule: dist-tag latest stays on v1 while v2 uses tag v2.",
        },
        {
          id: "m2",
          type: "assistant",
          content: [
            {
              type: "text",
              text: "Understood, I will keep dist-tag latest on v1.",
            },
          ],
        },
      ],
      generateText: async () => ({
        text: JSON.stringify({
          ops: [
            {
              op: "add",
              scope: "project",
              category: "decision",
              text: "Keep npm dist-tag latest on v1; publish 2.x to tag v2.",
            },
          ],
        }),
      }),
    });

    // 会话 s1 先冻结初始空快照
    const s1Before = await harness.buildSystemParts("s1");
    expect(s1Before).toHaveLength(1); // 无记忆时只注入极简静态指令

    // 触发 experimental.idle → 后台观察者静默写入项目 MEMORY.md
    await harness.triggerIdle("s1");

    // s1 当前快照保持冻结不变（100% 保住 KV Cache）
    const s1AfterIdle = await harness.buildSystemParts("s1");
    expect(s1AfterIdle).toEqual(s1Before);

    // 新会话 s2 开局即自动注入刚刚后台沉淀的决策，无需搜索！
    const s2System = await harness.buildSystem("s2");
    expect(s2System).toContain('<memory data-only="true">');
    expect(s2System).toContain("Keep npm dist-tag latest on v1");

    // 验证落盘 Markdown 干净人类可读
    const projFiles = fs.readdirSync(path.join(memoryDir, "projects"), {
      recursive: true,
    }) as string[];
    expect(projFiles.some((f) => f.endsWith("MEMORY.md"))).toBe(true);

    // session.deleted 正常清理，compaction 也会刷新 s1 快照
    await harness.triggerCompaction("s1", []);
    const s1AfterCompaction = await harness.buildSystem("s1");
    expect(s1AfterCompaction).toContain("Keep npm dist-tag latest on v1");

    await harness.emitEvent({
      type: "session.deleted",
      data: { sessionID: "s1" },
    });

    await harness.cleanup();
  });
});

test("tool rejects invalid scope/id combinations instead of silently misrouting", async () => {
  await withTempHome(async () => {
    // 在 memory 目录下的项目路径会被 detectProject 排除 → projectId 为 null
    const noProjectDir = path.join(
      process.env.HOME!,
      ".config",
      "opencode",
      "memory",
    );
    const harness = await createV2Harness(MemoryPlugin, {
      options: {},
      projectDirectory: noProjectDir,
    });

    const rememberAll = await harness.executeMemory(
      { action: "remember", text: "Should be rejected", scope: "all" },
      "s1",
    );
    expect(rememberAll).toMatch(/scope 'all' is not valid for remember/);

    const listProject = await harness.executeMemory(
      { action: "list", scope: "project" },
      "s1",
    );
    expect(listProject).toMatch(/no project detected/i);

    const forgetProjectId = await harness.executeMemory(
      { action: "forget", id: "p1" },
      "s1",
    );
    expect(forgetProjectId).toMatch(/requires a project context/i);

    const forgetBadId = await harness.executeMemory(
      { action: "forget", id: "z9" },
      "s1",
    );
    expect(forgetBadId).toMatch(/id must look like/i);

    // 无项目时 remember 的 project 默认降级为 global（保持文档约定）
    const fallback = await harness.executeMemory(
      { action: "remember", text: "Fallback global fact.", scope: "project" },
      "s1",
    );
    expect(fallback).toContain("[global] Remembered [g1]");

    await harness.cleanup();
  });
});

test("setup rejects remote config options with migration error", async () => {
  await withTempHome(async () => {
    await expect(
      createV2Harness(MemoryPlugin, { options: { mode: "remote" } }),
    ).rejects.toThrow(/@devcxl\/cabbage-memory/);
  });
});
