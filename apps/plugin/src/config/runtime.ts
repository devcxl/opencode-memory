import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import type {
  MemoryConfig,
  MemoryLimits,
  ObserverConfig,
  ObserverModelRef,
} from "../types.js";

/**
 * 将 JSONC 字符串剥离单行/多行注释与尾部逗号（`,]`、`,}`），
 * 全程尊重双引号字符串字面量，不误伤 `"https://..."` 或字符串内的 `,}`。
 */
function stripJsoncCommentsAndTrailingCommas(raw: string): string {
  let withoutComments = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < raw.length && raw[i] !== "\n" && raw[i] !== "\r") {
        i++;
      }
      if (i < raw.length) {
        withoutComments += raw[i];
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) {
        if (raw[i] === "\n") {
          withoutComments += "\n";
        }
        i++;
      }
      i++;
      continue;
    }

    withoutComments += ch;
  }

  let result = "";
  inString = false;
  escaped = false;

  for (let i = 0; i < withoutComments.length; i++) {
    const ch = withoutComments[i];

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }

    if (ch === ",") {
      let j = i + 1;
      while (j < withoutComments.length && /\s/.test(withoutComments[j])) {
        j++;
      }
      if (withoutComments[j] === "}" || withoutComments[j] === "]") {
        continue;
      }
    }

    result += ch;
  }

  return result;
}

function parseConfigFile(raw: string): unknown {
  return JSON.parse(stripJsoncCommentsAndTrailingCommas(raw));
}

export const DEFAULT_MEMORY_LIMITS: MemoryLimits = {
  globalMaxChars: 2000,
  globalMaxFacts: 30,
  projectMaxChars: 3000,
  projectMaxFacts: 40,
  alwaysOnMaxChars: 2500,
};

export const DEFAULT_OBSERVER_CONFIG: ObserverConfig = {
  enabled: true,
  cooldownMs: 30_000,
  minDigestChars: 120,
  timeoutMs: 12_000,
};

/**
 * 远程模式已迁出本包。
 * 仍然识别旧的 `mode: "remote"` / `remote` 配置和 `OPM_MODE=remote`，
 * 但只用于抛出迁移错误，绝不静默回退 local。
 */
const REMOTE_MIGRATION_MESSAGE = [
  "[opencode-memory] Remote mode is no longer supported in this package.",
  "Remote memory (Cloudflare Worker + web console) has moved to @devcxl/cabbage-memory.",
  'Remove `mode: "remote"` / `remote` from your opencode config and unset',
  "OPM_MODE / OPM_API_URL / OPM_API_KEY, then reinstall this plugin.",
  "If you still need remote memory, install @devcxl/cabbage-memory.",
].join(" ");

function getHomeDir(): string {
  return process.env.HOME || os.homedir();
}

/** 根据平台获取 memory 目录路径。Windows 使用 AppData，其他平台使用 ~/.config */
export function getMemoryDir(): string {
  const home = getHomeDir();
  if (os.platform() === "win32") {
    return path.join(home, "AppData", "Roaming", "opencode", "memory");
  }
  return path.join(home, ".config", "opencode", "memory");
}

function findPluginOptions(
  cfg: Record<string, unknown>,
): Record<string, unknown> | undefined {
  let result: Record<string, unknown> | undefined;

  const legacyEntries = cfg.plugin;
  if (Array.isArray(legacyEntries)) {
    for (const entry of legacyEntries) {
      if (
        Array.isArray(entry) &&
        entry.length >= 2 &&
        typeof entry[0] === "string" &&
        entry[0].includes("opencode-memory")
      ) {
        const opts = entry[1];
        if (opts && typeof opts === "object") {
          result = opts as Record<string, unknown>;
        }
      }
    }
  }

  const entries = cfg.plugins;
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

      const candidate = entry as { package?: unknown; options?: unknown };
      if (
        typeof candidate.package === "string" &&
        candidate.package.includes("opencode-memory") &&
        candidate.options &&
        typeof candidate.options === "object"
      ) {
        result = candidate.options as Record<string, unknown>;
      }
    }
  }

  return result;
}

/** 获取插件配置对象（完整的嵌套 JSON 对象） */
export function getPluginConfigObject(): Record<string, unknown> | undefined {
  const configPath = getOpencodeConfigPath();

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf-8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") {
      console.warn(
        `[opencode-memory] Failed to read ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return undefined;
  }

  try {
    const cfg = parseConfigFile(raw) as Record<string, unknown>;
    return findPluginOptions(cfg);
  } catch (error) {
    console.warn(
      `[opencode-memory] Failed to parse ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

function assertLocalOnly(pluginOpts: Record<string, unknown>): void {
  const hasRemoteOptions =
    pluginOpts.mode === "remote" ||
    (pluginOpts.remote !== undefined && pluginOpts.remote !== null);

  if (process.env.OPM_MODE === "remote" || hasRemoteOptions) {
    throw new Error(REMOTE_MIGRATION_MESSAGE);
  }
}

function parseNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.floor(value);
  return rounded >= 0 ? rounded : undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  const parsed = parseNonNegativeInt(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function parseLimits(raw: unknown): MemoryLimits {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_MEMORY_LIMITS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    globalMaxChars:
      parsePositiveInt(obj.globalMaxChars) ??
      parsePositiveInt(obj.memory) ??
      DEFAULT_MEMORY_LIMITS.globalMaxChars,
    globalMaxFacts:
      parsePositiveInt(obj.globalMaxFacts) ??
      DEFAULT_MEMORY_LIMITS.globalMaxFacts,
    projectMaxChars:
      parsePositiveInt(obj.projectMaxChars) ??
      parsePositiveInt(obj.projectMemory) ??
      DEFAULT_MEMORY_LIMITS.projectMaxChars,
    projectMaxFacts:
      parsePositiveInt(obj.projectMaxFacts) ??
      DEFAULT_MEMORY_LIMITS.projectMaxFacts,
    alwaysOnMaxChars:
      parsePositiveInt(obj.alwaysOnMaxChars) ??
      DEFAULT_MEMORY_LIMITS.alwaysOnMaxChars,
  };
}

function parseObserverModel(raw: unknown): ObserverModelRef | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(
      "[opencode-memory] Invalid observer.model: expected an object with providerID and id.",
    );
  }
  const obj = raw as Record<string, unknown>;
  const providerID =
    typeof obj.providerID === "string" ? obj.providerID.trim() : "";
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!providerID || !id) {
    throw new Error(
      "[opencode-memory] Invalid observer.model: both providerID and id are required.",
    );
  }
  return {
    providerID,
    id,
    ...(typeof obj.variant === "string" && obj.variant.trim()
      ? { variant: obj.variant.trim() }
      : {}),
  };
}

function parseObserverConfig(raw: unknown): ObserverConfig {
  if (typeof raw === "boolean") {
    return { ...DEFAULT_OBSERVER_CONFIG, enabled: raw };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_OBSERVER_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const model = parseObserverModel(obj.model);
  return {
    enabled:
      typeof obj.enabled === "boolean"
        ? obj.enabled
        : DEFAULT_OBSERVER_CONFIG.enabled,
    cooldownMs:
      parseNonNegativeInt(obj.cooldownMs) ?? DEFAULT_OBSERVER_CONFIG.cooldownMs,
    minDigestChars:
      parseNonNegativeInt(obj.minDigestChars) ??
      DEFAULT_OBSERVER_CONFIG.minDigestChars,
    timeoutMs:
      parsePositiveInt(obj.timeoutMs) ?? DEFAULT_OBSERVER_CONFIG.timeoutMs,
    ...(model ? { model } : {}),
  };
}

/**
 * 生成 v3 运行时配置对象。
 * 插件 options 覆盖 opencode.json 中的同名配置；远程配置会被迁移守卫直接拒绝。
 */
export function loadConfig(overrides?: Record<string, unknown>): MemoryConfig {
  const pluginOpts: Record<string, unknown> = {
    ...getPluginConfigObject(),
    ...overrides,
  };

  assertLocalOnly(pluginOpts);

  return {
    memoryDir: getMemoryDir(),
    limits: parseLimits(pluginOpts.limits),
    observer: parseObserverConfig(pluginOpts.observer),
  };
}

/** 获取 opencode 配置文件路径 */
export function getOpencodeConfigPath(): string {
  return path.join(getHomeDir(), ".config", "opencode", "opencode.json");
}

/** 检查是否启用 debug 日志 */
export function isDebugEnabled(): boolean {
  return process.env.OPM_DEBUG === "1";
}
