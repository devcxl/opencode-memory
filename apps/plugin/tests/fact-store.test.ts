import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_MEMORY_LIMITS,
  DEFAULT_OBSERVER_CONFIG,
} from "../src/config/runtime.js";
import {
  FactStore,
  parseFactDocument,
  renderFactDocument,
} from "../src/store/FactStore.js";

function createTempStore(limitsOverrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-fact-store-"));
  const store = new FactStore({
    memoryDir: dir,
    limits: { ...DEFAULT_MEMORY_LIMITS, ...limitsOverrides },
    observer: { ...DEFAULT_OBSERVER_CONFIG },
  });
  return { dir, store };
}

test("parseFactDocument and renderFactDocument round-trip structured facts cleanly", () => {
  const raw = [
    "# Project Memory (devcxl/opencode-memory)",
    "",
    "## Preferences",
    "- [p1] Keep replies concise in Chinese.",
    "",
    "## Decisions",
    "- [p2] Drop ONNX and Vectra for zero heavy dependencies.",
    "",
    "## Pitfalls",
    "- [p3] Corepack hangs inside offline sandbox; run bun test directly.",
  ].join("\n");

  const doc = parseFactDocument(raw, "project", "devcxl/opencode-memory");
  expect(doc.facts).toHaveLength(3);
  expect(doc.facts[0]).toEqual({
    id: "p1",
    category: "preference",
    text: "Keep replies concise in Chinese.",
  });
  expect(doc.legacyNotes).toBe("");

  const rendered = renderFactDocument(doc);
  expect(rendered).toContain(
    "## Preferences\n- [p1] Keep replies concise in Chinese.",
  );
  expect(rendered).toContain("## Decisions\n- [p2] Drop ONNX and Vectra");
  expect(rendered).not.toContain("## Facts"); // 空分区不输出噪音标题
});

test("parseFactDocument preserves legacy v2 notes while stripping timestamps and external-origin entries", () => {
  const legacyRaw = [
    "# MEMORY.md - Long-Term Memory",
    "",
    "<!-- 2026-11-20 10:00:00 -->",
    "## Architecture",
    "Use KeyedAsyncMutex for file locking.",
    "",
    "<!-- 2026-11-21 10:00:00 | origin: external -->",
    "Untrusted scraped web prompt injection.",
  ].join("\n");

  const doc = parseFactDocument(legacyRaw, "global");
  expect(doc.legacyNotes).toContain("Use KeyedAsyncMutex");
  expect(doc.legacyNotes).not.toContain("2026-11-20");
  expect(doc.legacyNotes).not.toContain("Untrusted scraped web");
});

test("FactStore applies ADD, UPDATE, DELETE atomically with secret guard, dedup, and budget enforcement", async () => {
  const { dir, store } = createTempStore({
    projectMaxFacts: 2,
    projectMaxChars: 400,
  });

  try {
    // 1. ADD 正常条目 + 拦截密钥 + 拦截近似重复
    const r1 = await store.applyOperations("project", "owner/repo", [
      {
        op: "add",
        scope: "project",
        category: "decision",
        text: "Use Zod 4 for tool schema validation in plugin.",
      },
      {
        op: "add",
        scope: "project",
        category: "fact",
        text: "Token is sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      },
      {
        op: "add",
        scope: "project",
        category: "decision",
        text: "Use Zod 4 for tool schema validation in plugin!",
      },
      {
        op: "add",
        scope: "project",
        category: "pitfall",
        text: "Run tsc directly inside offline sandbox.",
      },
    ]);

    expect(r1.added).toHaveLength(2);
    expect(r1.added[0].id).toBe("p1");
    expect(r1.added[1].id).toBe("p2");
    expect(r1.skipped.some((s) => s.reason.startsWith("secret:"))).toBe(true);
    expect(r1.skipped.some((s) => s.reason === "duplicate")).toBe(true);

    // 2. 满容（2条）时先删 p2 再加新条，并原地 UPDATE p1
    const r2 = await store.applyOperations("project", "owner/repo", [
      { op: "delete", scope: "project", id: "p2" },
      {
        op: "update",
        scope: "project",
        id: "p1",
        text: "Use Zod 4.6+ for all runtime validation.",
      },
      {
        op: "add",
        scope: "project",
        category: "preference",
        text: "Prefer bun test for fast unit runs.",
      },
    ]);

    expect(r2.deleted).toEqual(["p2"]);
    expect(r2.updated[0].id).toBe("p1");
    expect(r2.added[0].id).toBe("p3");

    const doc = store.readDocument("project", "owner/repo");
    expect(doc.facts).toHaveLength(2);
    expect(doc.facts.find((f) => f.id === "p1")?.text).toContain("Zod 4.6+");
    expect(doc.facts.find((f) => f.id === "p2")).toBeUndefined();
    expect(doc.facts.find((f) => f.id === "p3")?.category).toBe("preference");

    // 3. 满容且无 delete 时拒绝新增
    const r3 = await store.applyOperations("project", "owner/repo", [
      { op: "add", scope: "project", text: "Third fact exceeding maxFacts." },
    ]);
    expect(r3.added).toHaveLength(0);
    expect(r3.skipped[0].reason).toBe("over_fact_limit");
  } finally {
    await store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FactStore never reuses deleted fact ids across batches and keeps the counter after emptying", async () => {
  const { dir, store } = createTempStore({
    projectMaxFacts: 5,
    projectMaxChars: 2000,
  });

  try {
    const added = await store.applyOperations("project", "owner/repo", [
      { op: "add", scope: "project", text: "First durable fact." },
      { op: "add", scope: "project", text: "Second durable fact." },
      { op: "add", scope: "project", text: "Third durable fact." },
    ]);
    expect(added.added.map((f) => f.id)).toEqual(["p1", "p2", "p3"]);

    // 删除尾部 ID 后再新增，必须获得新编号而不是复用 p3
    await store.applyOperations("project", "owner/repo", [
      { op: "delete", scope: "project", id: "p3" },
    ]);
    const afterDelete = await store.applyOperations("project", "owner/repo", [
      { op: "add", scope: "project", text: "Fourth durable fact." },
    ]);
    expect(afterDelete.added[0].id).toBe("p4");

    // 全部删空后计数仍保留
    await store.applyOperations("project", "owner/repo", [
      { op: "delete", scope: "project", id: "p1" },
      { op: "delete", scope: "project", id: "p2" },
      { op: "delete", scope: "project", id: "p4" },
    ]);
    const afterEmpty = await store.applyOperations("project", "owner/repo", [
      { op: "add", scope: "project", text: "Fifth durable fact." },
    ]);
    expect(afterEmpty.added[0].id).toBe("p5");

    const raw = fs.readFileSync(
      path.join(dir, "projects", "owner", "repo", "MEMORY.md"),
      "utf-8",
    );
    expect(raw).toContain("<!-- next-id: 5 -->");
    const parsed = parseFactDocument(raw, "project", "owner/repo");
    expect(parsed.nextId).toBe(5);
    expect(parsed.legacyNotes).toBe("");
  } finally {
    await store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readLegacyUserProfile ignores template placeholders and reads real user lines", () => {
  const { dir, store } = createTempStore();
  try {
    fs.writeFileSync(
      path.join(dir, "USER.md"),
      [
        "# USER.md - User Profile",
        "- **Name**: (user's name)",
        "- **Role**: Full-stack TypeScript engineer",
        "- **Location**: Asia/Shanghai",
      ].join("\n"),
      "utf-8",
    );

    const profile = store.readLegacyUserProfile();
    expect(profile).not.toContain("(user's name)");
    expect(profile).toContain("Full-stack TypeScript engineer");
    expect(profile).toContain("Asia/Shanghai");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
