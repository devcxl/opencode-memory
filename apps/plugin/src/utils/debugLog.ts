import { isDebugEnabled } from "../config/runtime.js";

/** 仅在 OPM_DEBUG=1 时输出调试日志（不记录对话内容与事实文本） */
export function debugLog(message: string): void {
  if (isDebugEnabled()) {
    console.debug(`[opencode-memory] ${message}`);
  }
}
