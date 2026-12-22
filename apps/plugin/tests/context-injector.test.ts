import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_MEMORY_LIMITS,
  DEFAULT_OBSERVER_CONFIG,
} from "../src/config/runtime.js";
import { FactStore } from "../src/store/FactStore.js";
import {
  ContextInjector,
  STATIC_MEMORY_INSTRUCTIONS,
  isTrivialUserPrompt,
} from "../src/recall/ContextInjector.js";

test("STATIC_MEMORY_INSTRUCTIONS stays ultra-slim (< 350 chars)", () => {
  expect(STATIC_MEMORY_INSTRUCTIONS.length).toBeLessThan(350);
  expect(STATIC_MEMORY_INSTRUCTIONS).toContain("data-only");
});

test("isTrivialUserPrompt filters greetings/commands and allows CJK & code queries", () => {
  expect(isTrivialUserPrompt("ok")).toBe(true);
  expect(isTrivialUserPrompt("继续")).toBe(true);
  expect(isTrivialUserPrompt("/compact")).toBe(true);
  expect(isTrivialUserPrompt("部署报错")).toBe(false);
  expect(isTrivialUserPrompt("ECONNREFUSED")).toBe(false);
});

test("ContextInjector puts all compact facts always-on when within alwaysOnMaxChars", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-ctx-fit-"));
  const store = new FactStore({
    memoryDir: dir,
    limits: { ...DEFAULT_MEMORY_LIMITS, alwaysOnMaxChars: 2500 },
    observer: { ...DEFAULT_OBSERVER_CONFIG },
  });

  try {
    await store.applyOperations("global", null, [
      { op: "add", scope: "global", category: "preference", text: "Reply in concise Chinese." },
    ]);
    await store.applyOperations("project", "owner/repo", [
      { op: "add", scope: "project", category: "decision", text: "Use bun test offline." },
    ]);

    const injector = new ContextInjector(store, {
      ...DEFAULT_MEMORY_LIMITS,
      alwaysOnMaxChars: 2500,
    });
    const built = injector.buildFrozenContext("owner/repo");

    expect(built.overflowFacts).toHaveLength(0);
    expect(built.memoryContext).toContain('<memory data-only="true">');
    expect(built.memoryContext).toContain("[p1] (decision) Use bun test offline.");
    expect(built.memoryContext).toContain("[g1] (preference) Reply in concise Chinese.");

    await store.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ContextInjector prioritizes preferences/decisions always-on and micro-recalls overflow facts onto last user message", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-ctx-over-"));
  const limits = { ...DEFAULT_MEMORY_LIMITS, alwaysOnMaxChars: 130 };
  const store = new FactStore({
    memoryDir: dir,
    limits,
    observer: { ...DEFAULT_OBSERVER_CONFIG },
  });

  try {
    await store.applyOperations("project", "owner/repo", [
      {
        op: "add",
        scope: "project",
        category: "preference",
        text: "Always answer concisely in Chinese.",
      },
      {
        op: "add",
        scope: "project",
        category: "decision",
        text: "Keep zero native dependencies in plugin.",
      },
      {
        op: "add",
        scope: "project",
        category: "pitfall",
        text: "Corepack hangs in offline sandbox; invoke tsc and bun test directly.",
      },
    ]);

    const injector = new ContextInjector(store, limits);
    const built = injector.buildFrozenContext("owner/repo");

    // 偏好与决策常驻，pitfall 进入溢出池
    expect(built.memoryContext).toContain("[p1]");
    expect(built.overflowFacts.some((f) => f.id === "p3")).toBe(true);

    // 匹配到溢出池中的 Corepack 踩坑事实 → 附着于最后一条 user 消息尾部
    const event = {
      sessionID: "s-over",
      messages: [
        {
          id: "u1",
          role: "user",
          content: [
            {
              type: "text",
              text: "Why does Corepack hang inside offline sandbox?",
            },
          ],
        },
      ],
    };

    const attached = injector.attachOverflowRecall(event, built.overflowFacts);
    expect(attached).toBe(true);
    expect(event.messages[0].content).toHaveLength(2);
    expect((event.messages[0].content[1] as any).text).toContain(
      '<recalled-memory data-only="true">',
    );
    expect((event.messages[0].content[1] as any).text).toContain("[p3]");

    // 寒暄不触发溢出召回
    const trivialEvent = {
      sessionID: "s-over",
      messages: [
        { id: "u2", role: "user", content: [{ type: "text", text: "好的" }] },
      ],
    };
    expect(injector.attachOverflowRecall(trivialEvent, built.overflowFacts)).toBe(
      false,
    );

    await store.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
