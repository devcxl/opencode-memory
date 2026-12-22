import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_MEMORY_LIMITS,
  DEFAULT_OBSERVER_CONFIG,
  getMemoryDir,
  getPluginConfigObject,
  isDebugEnabled,
  loadConfig,
} from "../src/config/runtime.js";
import { detectProject } from "../src/utils/projectDetector.js";
import { validateProjectId } from "../src/utils/projectId.js";
import { BackgroundSyncQueue } from "../src/utils/backgroundQueue.js";
import { gitCommit } from "../src/utils/git.js";

function withTempHome(fn: (homeDir: string) => void | Promise<void>) {
  const prevHome = process.env.HOME;
  const prevMode = process.env.OPM_MODE;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "opm-v3-cfg-"));
  process.env.HOME = tmpHome;
  delete process.env.OPM_MODE;

  const restore = () => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevMode === undefined) delete process.env.OPM_MODE;
    else process.env.OPM_MODE = prevMode;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  };

  try {
    const res = fn(tmpHome);
    if (res && typeof (res as Promise<void>).then === "function") {
      return (res as Promise<void>).finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

function writeRawConfig(homeDir: string, raw: string) {
  const dir = path.join(homeDir, ".config", "opencode");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "opencode.json"), raw, "utf-8");
}

test("loadConfig returns defaults and parses JSONC comments + trailing commas", () => {
  withTempHome((homeDir) => {
    writeRawConfig(
      homeDir,
      `{
        // V2 plugins array with trailing commas
        "plugins": [
          {
            "package": "@devcxl/opencode-memory",
            "options": {
              "limits": { "alwaysOnMaxChars": 1800, },
              "observer": {
                "cooldownMs": 5000,
                "model": { "providerID": "anthropic", "id": "claude-haiku-4-5" },
              },
            },
          },
        ],
      }`,
    );

    const cfg = loadConfig();
    expect(cfg.memoryDir).toBe(getMemoryDir());
    expect(cfg.limits).toEqual({
      ...DEFAULT_MEMORY_LIMITS,
      alwaysOnMaxChars: 1800,
    });
    expect(cfg.observer).toEqual({
      ...DEFAULT_OBSERVER_CONFIG,
      cooldownMs: 5000,
      model: { providerID: "anthropic", id: "claude-haiku-4-5" },
    });
  });
});

test("loadConfig rejects remote mode options and OPM_MODE=remote with migration guidance", () => {
  withTempHome((homeDir) => {
    writeRawConfig(
      homeDir,
      JSON.stringify({
        plugins: [
          { package: "@devcxl/opencode-memory", options: { mode: "remote" } },
        ],
      }),
    );
    expect(() => loadConfig()).toThrow(/@devcxl\/cabbage-memory/);
  });

  withTempHome(() => {
    process.env.OPM_MODE = "remote";
    expect(() => loadConfig()).toThrow(/@devcxl\/cabbage-memory/);
  });

  withTempHome(() => {
    expect(() =>
      loadConfig({ remote: { apiUrl: "https://example.com" } }),
    ).toThrow(/@devcxl\/cabbage-memory/);
  });
});

test("loadConfig supports observer boolean shorthand and runtime overrides", () => {
  withTempHome(() => {
    const disabled = loadConfig({ observer: false });
    expect(disabled.observer.enabled).toBe(false);
    expect(getPluginConfigObject()).toBeUndefined();
    expect(isDebugEnabled()).toBe(false);
  });
});

test("loadConfig rejects half-configured observer.model instead of silently ignoring it", () => {
  withTempHome((homeDir) => {
    writeRawConfig(
      homeDir,
      JSON.stringify({
        plugins: [
          {
            package: "@devcxl/opencode-memory",
            options: { observer: { model: { providerID: "half-cabbage" } } },
          },
        ],
      }),
    );
    expect(() => loadConfig()).toThrow(/Invalid observer\.model/);
  });

  withTempHome((homeDir) => {
    writeRawConfig(
      homeDir,
      JSON.stringify({
        plugins: [
          {
            package: "@devcxl/opencode-memory",
            options: { observer: { model: { id: "deepseek-v4.1-flash" } } },
          },
        ],
      }),
    );
    expect(() => loadConfig()).toThrow(/Invalid observer\.model/);
  });

  withTempHome(() => {
    expect(() => loadConfig({ observer: { model: "not-an-object" } })).toThrow(
      /Invalid observer\.model/,
    );
  });
});

test("validateProjectId blocks path traversal and absolute paths", () => {
  expect(() => validateProjectId("devcxl/opencode-memory")).not.toThrow();
  expect(() => validateProjectId("../escape")).toThrow(/path traversal/i);
  expect(() => validateProjectId("/abs/path")).toThrow(/absolute/i);
});

test("detectProject resolves git remote owner/repo and falls back to basename + hash", async () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-proj-"));
  try {
    execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
    execFileSync(
      "git",
      ["remote", "add", "origin", "git@github.com:devcxl/opencode-memory.git"],
      { cwd: repoDir, stdio: "ignore" },
    );
    expect(await detectProject(repoDir)).toBe("devcxl/opencode-memory");
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("detectProject sanitizes invalid remote identifiers into a safe project id", async () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-proj-weird-"));
  try {
    execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
    execFileSync(
      "git",
      ["remote", "add", "origin", "git@github.com:owner/我的 repo.git"],
      { cwd: repoDir, stdio: "ignore" },
    );
    const projectId = await detectProject(repoDir);
    expect(projectId).toMatch(/^owner\/repo\.[0-9a-f]{8}$/);
    expect(() => validateProjectId(projectId!)).not.toThrow();
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("BackgroundSyncQueue coalesces rapid writes on same file and isolates errors", async () => {
  const calls: string[] = [];
  const queue = new BackgroundSyncQueue(async (filePath, op) => {
    await new Promise((r) => setTimeout(r, 10));
    calls.push(`${path.basename(filePath)}:${op}`);
    if (op === "fail") throw new Error("boom");
  });

  queue.enqueue("/tmp/a.md", "op1");
  queue.enqueue("/tmp/a.md", "op2");
  queue.enqueue("/tmp/a.md", "op3");
  queue.enqueue("/tmp/b.md", "fail");
  await queue.flush();

  expect(calls).toEqual(["a.md:op3", "b.md:fail"]);
});

test("gitCommit stages only the target memory file inside memoryDir", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opm-git-"));
  try {
    const filePath = path.join(tmpDir, "MEMORY.md");
    const unrelated = path.join(tmpDir, "scratch.txt");
    fs.writeFileSync(filePath, "# Global Memory\n\n## Facts\n- [g1] test\n");
    fs.writeFileSync(unrelated, "ignore me");

    await gitCommit("memory(global): +1", filePath, tmpDir);

    const log = execFileSync(
      "git",
      ["log", "-n", "1", "--name-only", "--pretty=format:%s"],
      {
        cwd: tmpDir,
        encoding: "utf-8",
      },
    );
    expect(log).toContain("memory(global): +1");
    expect(log).toContain("MEMORY.md");
    expect(log).not.toContain("scratch.txt");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
