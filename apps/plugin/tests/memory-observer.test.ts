import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_MEMORY_LIMITS,
  DEFAULT_OBSERVER_CONFIG,
} from "../src/config/runtime.js";
import { FactStore } from "../src/store/FactStore.js";
import { MemoryObserver } from "../src/observer/MemoryObserver.js";
import {
  extractRequestMessagesDigest,
  extractSessionMessagesDigest,
} from "../src/observer/digest.js";
import { parseObserverOperations } from "../src/observer/operations.js";

test("parseObserverOperations parses fenced JSON and drops invalid entries", () => {
  const raw = [
    "```json",
    JSON.stringify({
      ops: [
        {
          op: "add",
          scope: "project",
          category: "decision",
          text: "Use bun test.",
        },
        { op: "update", scope: "global", id: "G1", text: "Reply in Chinese." },
        { op: "delete", scope: "project", id: "p2" },
        { op: "invalid", scope: "project", text: "ignored" },
      ],
    }),
    "```",
  ].join("\n");

  const ops = parseObserverOperations(raw);
  expect(ops).toHaveLength(3);
  expect(ops[0]).toEqual({
    op: "add",
    scope: "project",
    category: "decision",
    text: "Use bun test.",
  });
  expect(ops[1]).toEqual({
    op: "update",
    scope: "global",
    id: "g1",
    text: "Reply in Chinese.",
  });
  expect(ops[2]).toEqual({ op: "delete", scope: "project", id: "p2" });
});

test("extractSessionMessagesDigest slices incrementally after cursor and keeps tool errors + modified files", () => {
  const messages = [
    { id: "m1", type: "user", text: "Old message before cursor" },
    {
      id: "m2",
      type: "assistant",
      content: [{ type: "text", text: "Old reply" }],
    },
    {
      id: "m3",
      type: "user",
      text: 'Fix build error\n<recalled-memory data-only="true">- [p1] old</recalled-memory>',
    },
    {
      id: "m4",
      type: "assistant",
      model: { providerID: "openai", id: "gpt-5-mini" },
      content: [
        {
          type: "tool",
          tool: "bash",
          state: { status: "error", error: { message: "ENOENT tsconfig" } },
        },
        { type: "text", text: "Fixed path in build script." },
      ],
      snapshot: { files: ["apps/plugin/package.json"] },
    },
  ];

  const res = extractSessionMessagesDigest(messages, "m2");
  expect(res.lastMessageId).toBe("m4");
  expect(res.hasErrorSignal).toBe(true);
  expect(res.latestModel).toEqual({ providerID: "openai", id: "gpt-5-mini" });
  expect(res.digest).not.toContain("Old message before cursor");
  expect(res.digest).not.toContain("<recalled-memory");
  expect(res.digest).toContain("[tool-error bash]");
  expect(res.digest).toContain("[modified files]: apps/plugin/package.json");
});

test("extractSessionMessagesDigest truncates an oversized user turn instead of dropping it", () => {
  const longUserText = `偏好：回复先给结论。${"这是一段很长的背景说明。".repeat(500)}`;
  const messages = [
    { id: "u1", type: "user", text: longUserText },
    { id: "a1", type: "assistant", content: [{ type: "text", text: "OK" }] },
  ];

  const res = extractSessionMessagesDigest(messages);
  expect(res.digest.length).toBeLessThanOrEqual(6000);
  expect(res.digest.length).toBeGreaterThan(120);
  expect(res.digest).toContain("偏好：回复先给结论");
  expect(res.digest).toContain("[assistant]: OK");
});

test("digest redacts secrets before they are sent to the model provider", () => {
  const secret = "sk-abcdef1234567890abcdef";
  const sessionRes = extractSessionMessagesDigest([
    {
      id: "u1",
      type: "user",
      text: `临时 token 是 ${secret}，请记住偏好 pnpm。`,
    },
    { id: "a1", type: "assistant", content: [{ type: "text", text: "OK" }] },
  ]);
  expect(sessionRes.digest).not.toContain(secret);
  expect(sessionRes.digest).toContain("[REDACTED:API secret key (sk-*)]");
  expect(sessionRes.digest).toContain("请记住偏好 pnpm");

  const compactionRes = extractRequestMessagesDigest([
    { role: "user", content: `token ${secret}` },
  ]);
  expect(compactionRes.digest).not.toContain(secret);
  expect(compactionRes.digest).toContain("[REDACTED:API secret key (sk-*)]");
});

test("MemoryObserver compaction waits for an in-flight idle observation instead of skipping", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-observer-lock-"));
  const store = new FactStore({
    memoryDir: dir,
    limits: { ...DEFAULT_MEMORY_LIMITS },
    observer: { ...DEFAULT_OBSERVER_CONFIG },
  });

  await store.applyOperations("project", "proj/lock", [
    {
      op: "add",
      scope: "project",
      category: "fact",
      text: "Seed fact before concurrent observations.",
    },
  ]);

  const calls: string[] = [];
  let releaseFirst!: (value: { text: string }) => void;

  const ctx: any = {
    session: {
      get: async () => ({}),
      context: async () => [
        {
          id: "m1",
          type: "user",
          text: "We decided the background observer must never reuse stale architecture notes in this project.",
        },
      ],
    },
    experimental: {
      generate: {
        text: (input: any) => {
          calls.push(input.prompt);
          if (calls.length === 1) {
            return new Promise<{ text: string }>((resolve) => {
              releaseFirst = resolve;
            });
          }
          return Promise.resolve({
            text: JSON.stringify({
              ops: [
                {
                  op: "update",
                  scope: "project",
                  id: "p1",
                  text: "Compaction waited for the in-flight idle observer.",
                },
              ],
            }),
          });
        },
      },
    },
  };

  const observer = new MemoryObserver({
    ctx,
    store,
    projects: { resolve: async () => "proj/lock" } as any,
    config: {
      enabled: true,
      cooldownMs: 0,
      minDigestChars: 20,
      timeoutMs: 5000,
    },
  });

  try {
    const idlePromise = observer.observeOnIdle("s1");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1);

    const compactionPromise = observer.observeBeforeCompaction({
      sessionID: "s1",
      messages: [
        {
          role: "user",
          content:
            "Compaction must wait for the in-flight observer and still extract the latest decision before history is dropped.",
        },
      ],
    });

    // 压缩兜底应等待已进行中的 idle 观察，而不是直接返回 false
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);

    releaseFirst({
      text: JSON.stringify({
        ops: [
          {
            op: "add",
            scope: "project",
            category: "fact",
            text: "Idle observation completed while compaction was queued.",
          },
        ],
      }),
    });

    const [idleChanged, compactionChanged] = await Promise.all([
      idlePromise,
      compactionPromise,
    ]);

    expect(idleChanged).toBe(true);
    expect(compactionChanged).toBe(true);
    expect(calls).toHaveLength(2);

    const doc = store.readDocument("project", "proj/lock");
    expect(doc.facts.map((f) => f.text)).toContain(
      "Compaction waited for the in-flight idle observer.",
    );
    expect(doc.facts.map((f) => f.text)).toContain(
      "Idle observation completed while compaction was queued.",
    );

    await store.flush();
  } finally {
    await store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MemoryObserver runs incremental ADD/UPDATE on idle, respects cooldown/cursor, skips subagents, and flushes on compaction", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-observer-"));
  const store = new FactStore({
    memoryDir: dir,
    limits: { ...DEFAULT_MEMORY_LIMITS },
    observer: { ...DEFAULT_OBSERVER_CONFIG },
  });

  const generateCalls: Array<{ prompt: string; model?: unknown }> = [];
  let nextResponse = JSON.stringify({
    ops: [
      {
        op: "add",
        scope: "project",
        category: "decision",
        text: "All plugin tests run via bun test without network access.",
      },
    ],
  });
  let sessionMessages: any[] = [
    {
      id: "m1",
      type: "user",
      text: "Let us switch our plugin architecture to pure TypeScript without ONNX or Vectra, and always run tests with bun test offline.",
    },
    {
      id: "m2",
      type: "assistant",
      content: [
        {
          type: "text",
          text: "Agreed. We removed ONNX and Vectra and verified bun test runs offline in under 2 seconds.",
        },
      ],
    },
  ];
  let parentID: string | undefined;
  let fakeNow = 100_000;

  const ctx: any = {
    session: {
      get: async () => ({
        model: { providerID: "default", id: "default-model" },
        ...(parentID ? { parentID } : {}),
      }),
      context: async () => sessionMessages,
    },
    experimental: {
      generate: {
        text: async (input: any) => {
          generateCalls.push(input);
          return { text: nextResponse };
        },
      },
    },
  };

  const projects: any = {
    resolve: async () => "devcxl/opencode-memory",
  };

  const observer = new MemoryObserver({
    ctx,
    store,
    projects,
    now: () => fakeNow,
    config: {
      enabled: true,
      cooldownMs: 30_000,
      minDigestChars: 80,
      timeoutMs: 5000,
      model: { providerID: "google", id: "gemini-flash-lite" },
    },
  });

  try {
    // 1. 首次 idle 提取成功并透传配置的 observer.model
    const changed1 = await observer.observeOnIdle("s1");
    expect(changed1).toBe(true);
    expect(generateCalls).toHaveLength(1);
    expect(generateCalls[0].model).toEqual({
      providerID: "google",
      id: "gemini-flash-lite",
    });
    expect(
      store.readDocument("project", "devcxl/opencode-memory").facts,
    ).toHaveLength(1);

    // 2. 冷却期内不重复调用 LLM
    fakeNow += 5_000;
    const duringCooldown = await observer.observeOnIdle("s1");
    expect(duringCooldown).toBe(false);
    expect(generateCalls).toHaveLength(1);

    // 3. 冷却期过后但无新增消息，0 LLM 调用
    fakeNow += 40_000;
    const noNewMsgs = await observer.observeOnIdle("s1");
    expect(noNewMsgs).toBe(false);
    expect(generateCalls).toHaveLength(1);

    // 4. 新增短寒暄消息，低于 minDigestChars 且无报错 → 跳过 0 LLM 调用
    sessionMessages = [
      ...sessionMessages,
      { id: "m3", type: "user", text: "ok thanks" },
    ];
    const trivial = await observer.observeOnIdle("s1");
    expect(trivial).toBe(false);
    expect(generateCalls).toHaveLength(1);

    // 5. subagent 子会话（parentID 存在）直接跳过
    parentID = "parent-session";
    const subRes = await observer.observeOnIdle("s-sub");
    expect(subRes).toBe(false);
    expect(generateCalls).toHaveLength(1);
    parentID = undefined;

    // 6. compaction 钩子无视冷却强制兜底，并执行 UPDATE 覆盖旧条目 p1
    nextResponse = JSON.stringify({
      ops: [
        {
          op: "update",
          scope: "project",
          id: "p1",
          category: "decision",
          text: "Plugin uses zero heavy deps and bun test offline.",
        },
      ],
    });
    const compacted = await observer.observeBeforeCompaction({
      sessionID: "s1",
      messages: [
        {
          role: "user",
          content:
            "Please refine our architecture decision: zero heavy deps and bun test offline for all suites.",
        },
        {
          role: "assistant",
          content: "Done, verified typecheck and bun test pass cleanly.",
        },
      ],
    });
    expect(compacted).toBe(true);
    expect(generateCalls).toHaveLength(2);
    const updatedDoc = store.readDocument("project", "devcxl/opencode-memory");
    expect(updatedDoc.facts).toHaveLength(1);
    expect(updatedDoc.facts[0].text).toContain("zero heavy deps");

    await store.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
