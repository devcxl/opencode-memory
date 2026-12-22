import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { getMemoryDir } from "../config/runtime.js";
import { KeyedAsyncMutex } from "./asyncMutex.js";

const gitLocks = new KeyedAsyncMutex();

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** 以 execFile（不经过 shell）异步执行 git，避免阻塞事件循环与命令注入 */
function git(args: string[], cwd: string): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      { cwd, encoding: "utf-8", maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: (stdout ?? "").trim(),
          stderr: (stderr ?? "").trim(),
        });
      },
    );
  });
}

/**
 * 确保 memory 目录是一个 git 仓库。
 * 如果已有 .git 或在已有仓库中则跳过；否则初始化并设置 identity。
 * 用 git 做版本管理而非手动备份，降低数据丢失风险。
 */
export async function ensureGitRepo(
  memoryDir: string = getMemoryDir(),
): Promise<void> {
  const gitDir = path.join(memoryDir, ".git");

  if (fs.existsSync(gitDir)) {
    return;
  }

  // 检查是否已属于某个 git 仓库（例如用户自己的项目）
  const insideWorkTree = await git(
    ["rev-parse", "--is-inside-work-tree"],
    memoryDir,
  );
  if (insideWorkTree.ok && insideWorkTree.stdout === "true") {
    return;
  }

  const init = await git(["init"], memoryDir);
  if (!init.ok) {
    console.error(`[git] Failed to initialize repo: ${init.stderr}`);
    return;
  }

  await git(["config", "user.name", "OpenCode Memory"], memoryDir);
  await git(["config", "user.email", "memory@opencode.local"], memoryDir);
}

/**
 * 执行 git add + commit。
 * 先确保仓库存在，再检查是否有变更，没有变更则跳过提交。
 *
 * 路径安全：
 * - 先找到真正的 repo root（支持 memory 目录为现有仓库子目录的场景）
 * - 校验相对路径不超出 repo 根目录（防止路径穿越）
 * - 仅对具体文件路径 add + commit，避免意外提交整个目录
 *
 * @param operation - 用于 commit message 的操作描述，如 "memory(global): +1"
 */
export async function gitCommit(
  operation: string,
  filePath: string,
  memoryDir: string = getMemoryDir(),
  extraPaths: string[] = [],
): Promise<void> {
  await gitLocks.withLock(memoryDir, async () => {
    await ensureGitRepo(memoryDir);

    // 找到真正的仓库根目录（memory 目录可能属于另一个 git 仓库的子目录）
    let repoRoot = memoryDir;
    const topLevel = await git(["rev-parse", "--show-toplevel"], memoryDir);
    if (topLevel.ok && topLevel.stdout) {
      repoRoot = topLevel.stdout;
    }

    try {
      const relativePath = path.relative(repoRoot, filePath);
      // 路径穿越检查：相对路径不能以 .. 开头或为绝对路径
      if (
        relativePath === ".." ||
        relativePath.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativePath)
      ) {
        console.error(
          `[git] Refusing to commit path outside repo: ${filePath}`,
        );
        return;
      }

      // 收集所有需要 stage 的路径：主文件 + 额外文件
      const allPaths = [relativePath];
      for (const extra of extraPaths) {
        const relExtra = path.relative(repoRoot, extra);
        if (
          relExtra !== ".." &&
          !relExtra.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(relExtra)
        ) {
          allPaths.push(relExtra);
        }
      }

      // 保留磁盘存在或已在 git 索引中追踪的路径（支持提交删除操作）
      const candidatePaths: string[] = [];
      for (const p of allPaths) {
        if (fs.existsSync(path.join(repoRoot, p))) {
          candidatePaths.push(p);
          continue;
        }
        const tracked = await git(
          ["ls-files", "--error-unmatch", "--", p],
          repoRoot,
        );
        if (tracked.ok) {
          candidatePaths.push(p);
        }
      }

      if (candidatePaths.length === 0) {
        return;
      }

      // 过滤被 .gitignore 忽略的路径，避免 git add 失败
      const pathsToStage: string[] = [];
      for (const p of candidatePaths) {
        const ignored = await git(["check-ignore", "-q", "--", p], repoRoot);
        if (!ignored.ok) {
          pathsToStage.push(p);
        }
      }

      if (pathsToStage.length === 0) {
        return;
      }

      // 一次性 stage 所有路径（-A 支持同步暂存已删除的追踪文件）
      const add = await git(["add", "-A", "--", ...pathsToStage], repoRoot);
      if (!add.ok) {
        return;
      }

      // 检查是否有变更
      const status = await git(
        ["status", "--porcelain", "--", ...pathsToStage],
        repoRoot,
      );

      // 无变更时不生成空 commit，避免干扰历史
      if (!status.ok || !status.stdout) {
        return;
      }

      const commit = await git(
        ["commit", "-m", operation, "--", ...pathsToStage],
        repoRoot,
      );
      if (!commit.ok && !commit.stderr.includes("nothing to commit")) {
        console.error(`[git] Commit failed: ${commit.stderr}`);
      }
    } catch (err) {
      const errorMessage = (err as Error).message;
      if (!errorMessage.includes("nothing to commit")) {
        console.error(`[git] Commit failed: ${errorMessage}`);
      }
    }
  });
}
