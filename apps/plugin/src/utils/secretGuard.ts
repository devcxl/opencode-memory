interface SecretPattern {
  name: string;
  regex: RegExp;
}

const SECRET_PATTERNS: SecretPattern[] = [
  {
    name: "private key block",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    name: "GitHub token",
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  {
    name: "API secret key (sk-*)",
    regex: /\bsk-(?:proj-|ant-api\d+-|live-|test-)?[A-Za-z0-9_-]{20,}\b/,
  },
  {
    name: "AWS access key",
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: "Google API key",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    name: "Slack token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  },
  {
    name: "Bearer token",
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/,
  },
  {
    name: "database connection string with password",
    regex:
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/@]+:(?!<|password\b|\*+|changeme\b|your[_-])[^@\s]{6,}@/i,
  },
];

/** 检测文本中是否包含常见高危明文密钥/凭据 */
export function detectSecret(content: string): string | null {
  for (const { name, regex } of SECRET_PATTERNS) {
    if (regex.test(content)) return name;
  }
  return null;
}

/**
 * 将文本中的常见明文凭据替换为 `[REDACTED:<类型>]`。
 * 用于发送给模型 provider 前的摘要脱敏（不落盘、不改变存储行为）。
 */
export function redactSecrets(content: string): string {
  let result = content;
  for (const { name, regex } of SECRET_PATTERNS) {
    const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
    result = result.replace(
      new RegExp(regex.source, flags),
      `[REDACTED:${name}]`,
    );
  }
  return result;
}

/** 若检测到潜在明文凭据则抛出错误，防止写入 Markdown 与 Git 历史 */
export function assertNoSecrets(content: string): void {
  const matched = detectSecret(content);
  if (matched) {
    throw new Error(
      `Refused to persist potential secret (${matched}). Store environment variable names instead of raw credentials.`,
    );
  }
}
