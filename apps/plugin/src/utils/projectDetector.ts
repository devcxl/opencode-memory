import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { getMemoryDir } from "../config/runtime.js";
import { validateProjectId } from "./projectId.js";

/**
 * 探测当前目录所属的项目标识（异步执行 git，避免阻塞插件事件循环）。
 *
 * 三级 fallback 策略：
 * 1. git remote origin → 解析 owner/repo（最优先，保持现有行为）
 * 2. git rev-parse --show-toplevel → repo root basename（本地仓库无 remote）
 * 3. basename(cwd) + 路径哈希去重（最后兜底）
 *
 * 所有返回值都经过 sanitize，保证可直接作为 `projects/<projectId>/` 的安全路径片段。
 * 特殊目录（home、dotfiles、memory 自身）返回 null。
 *
 * @param cwd - 要探测的目录路径，默认 process.cwd()
 * @returns 项目 ID 或 null
 */
export async function detectProject(
  cwd: string = process.cwd(),
): Promise<string | null> {
  const resolved = path.resolve(cwd);

  // 排除 memory 自身目录（避免递归写入）
  if (isWithinMemoryDir(resolved)) return null;

  // 排除 home 和 dotfiles 目录（即使有 git remote 也不应识别为项目）
  if (isExcludedPath(resolved)) return null;

  // 策略 1：git remote origin → owner/repo
  const remoteId = await tryGetRemoteId(resolved);
  if (remoteId) return safeRemoteId(remoteId, resolved);

  // 策略 2：git rev-parse --show-toplevel → repo root basename
  // 适用于无 remote 的本地仓库（含 worktree、submodule 等场景）
  const repoRoot = await tryGetRepoRoot(resolved);
  if (repoRoot) {
    if (isExcludedPath(repoRoot)) return null;
    return deduplicateName(path.basename(repoRoot), repoRoot);
  }

  // 策略 3：目录名 + 路径哈希去重
  return deduplicateName(path.basename(resolved), resolved);
}

/** 执行 git 子命令并返回去除首尾空白的 stdout；失败返回 null */
function gitOutput(args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      { cwd, encoding: "utf-8", maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

/** 尝试从 git remote origin 解析项目 ID */
async function tryGetRemoteId(cwd: string): Promise<string | null> {
  const remoteUrl = await gitOutput(["remote", "get-url", "origin"], cwd);
  if (remoteUrl) return parseGitUrl(remoteUrl);
  return null;
}

/** 尝试获取 git 仓库根目录路径 */
async function tryGetRepoRoot(cwd: string): Promise<string | null> {
  const root = await gitOutput(["rev-parse", "--show-toplevel"], cwd);
  if (root) return path.resolve(root);
  return null;
}

/**
 * 判断路径是否为排除目录（home 目录、dotfiles 目录）。
 * 使用 path.relative 精确判断，避免误伤 ~/Projects/ 等正常路径。
 */
function isExcludedPath(dirPath: string): boolean {
  const homeDir = os.homedir();
  if (dirPath === homeDir) return true;

  // 仅排除以 . 开头的隐藏目录（如 ~/.config、~/.local）
  // 不排除 ~/Projects/、~/work/ 等正常目录
  const relative = path.relative(homeDir, dirPath);
  if (relative && !relative.startsWith("..")) {
    const segments = relative.split(path.sep);
    if (
      segments.length > 0 &&
      segments[0] !== "" &&
      segments[0].startsWith(".")
    ) {
      return true;
    }
  }
  return false;
}

/** 判断路径是否位于 memory 目录下 */
function isWithinMemoryDir(dirPath: string): boolean {
  const memoryDir = getMemoryDir();
  return dirPath.startsWith(memoryDir + path.sep) || dirPath === memoryDir;
}

function shortHash(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 8);
}

function sanitizeSegment(segment: string): string {
  const cleaned = segment
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned || "project";
}

/**
 * 同名目录去重：取目录名 + 路径 SHA256 前 8 位。
 * 如 "my-project" + hash("/home/user/work/my-project") → "my-project.a1b2c3d4"
 * 碰撞概率 ~1/4e9，对个人/小团队足够。
 */
function deduplicateName(name: string, dirPath: string): string {
  return `${sanitizeSegment(name)}.${shortHash(dirPath)}`;
}

/**
 * 规范化 git remote 解析出的项目 ID：
 * - 合法 ID 原样保留（保持 `owner/repo` 目录结构）；
 * - 含空格/Unicode/百分号等非法字符时按段清洗，并追加原值哈希避免碰撞；
 * - 仍不可用时退回“目录名 + 路径哈希”。
 */
function safeRemoteId(raw: string, cwd: string): string {
  try {
    validateProjectId(raw);
    return raw;
  } catch {}

  const segments = raw
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .map(sanitizeSegment);

  if (segments.length > 0) {
    const last = segments.pop()!;
    const candidate = [...segments, `${last}.${shortHash(raw)}`].join("/");
    try {
      validateProjectId(candidate);
      return candidate;
    } catch {}
  }

  return deduplicateName(path.basename(cwd), cwd);
}

/**
 * 从 git remote URL 中解析出 owner/repo 格式的项目 ID。
 * 支持 HTTPS、SSH 和 git@ 三种常见格式。
 */
function parseGitUrl(url: string): string | null {
  let match: RegExpMatchArray | null;

  match = url.match(/^https?:\/\/[^/]+\/(.+?)(?:\.git)?$/);
  if (match) return match[1];

  match = url.match(/^git@[^:]+:(.+?)(?:\.git)?$/);
  if (match) return match[1];

  match = url.match(/^ssh:\/\/git@[^/]+\/(.+?)(?:\.git)?$/);
  if (match) return match[1];

  return null;
}
