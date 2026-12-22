/**
 * 零依赖轻量中英文与代码标识符分词器：
 * - 英文/数字/代码标识符保留完整小写并按 camelCase / `_` / `-` / `.` 拆分；
 * - 中文保留单字与双字 bigram。
 */
export function tokenizeText(text: string): string[] {
  const tokens: string[] = [];
  if (!text) return tokens;

  const cleaned = text.replace(/[.,!?;:()[\]{}"'`~，。！？；：（）【】]/g, " ");
  const asciiMatches = cleaned.match(/[A-Za-z0-9_-]+/g);
  if (asciiMatches) {
    for (const raw of asciiMatches) {
      const lower = raw.toLowerCase();
      tokens.push(lower);

      const parts = raw
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .split(/[_\-\s]+/)
        .map((p) => p.toLowerCase())
        .filter((p) => p.length > 0);
      if (parts.length > 1) {
        for (const p of parts) {
          if (p !== lower) tokens.push(p);
        }
      }
    }
  }

  const cjkRuns = cleaned.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i++) {
        tokens.push(run[i]);
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

/** 计算两个文本之间的词元集合 Jaccard 相似度（用于近似事实去重） */
export function textJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeText(a));
  const setB = new Set(tokenizeText(b));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * 极轻量相关度打分（用于超常驻预算的溢出事实池 <1ms 微召回）：
 * 基于查询词元在候选文本中的加权命中率（长词/中文双字权重更高）。
 */
export function scoreFactRelevance(
  query: string,
  candidateText: string,
): number {
  const queryTokens = Array.from(new Set(tokenizeText(query)));
  if (queryTokens.length === 0) return 0;

  const candidateSet = new Set(tokenizeText(candidateText));
  if (candidateSet.size === 0) return 0;

  let matchedWeight = 0;
  let totalWeight = 0;
  let matchedCount = 0;

  for (const tok of queryTokens) {
    const weight = tok.length >= 2 ? 2 : 1;
    totalWeight += weight;
    if (candidateSet.has(tok)) {
      matchedWeight += weight;
      matchedCount += 1;
    }
  }

  if (matchedCount === 0 || totalWeight === 0) return 0;
  return matchedWeight / totalWeight;
}
