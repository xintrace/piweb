/**
 * 提示词 AI 增强：把输入框草稿改写为更清晰、具体、可执行的提示词。
 * 纯函数放在这里便于单测；模型调用由 server.mjs 路由完成。
 */

/** 单次增强接受的输入字符上限（避免把超长草稿整体发给模型） */
export const PROMPT_ENHANCE_MAX_CHARS = 12000;

/** 模型生成超时（毫秒） */
export const PROMPT_ENHANCE_TIMEOUT_MS = 45_000;

export const ENHANCE_SYSTEM_PROMPT = [
  "You are a prompt engineering expert. Rewrite the user's draft prompt into a clearer, more specific and actionable prompt for an AI coding agent.",
  "Rules:",
  "- Preserve the original language and the user's real intent; never invent requirements, facts, files, or names that are not implied by the draft.",
  "- Make the goal explicit and spell out the requirements, constraints, context and expected output that the draft implies.",
  "- Keep existing code blocks, file paths, commands, URLs, identifiers and technical terms unchanged.",
  "- If the draft is already clear and complete, keep it almost unchanged; never pad it or add placeholder sections such as \"[insert details here]\".",
  "- Keep it concise and well structured. Do not add prefaces, explanations, or markdown code fences around the whole answer.",
  "- Return only the enhanced prompt.",
].join("\n");

/** 归一化输入草稿：统一换行、去掉首尾空白；空内容返回 null */
export function normalizePromptEnhanceInput(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n").trim();
  return text || null;
}

/** 发给模型的用户消息 */
export function buildEnhancePrompt(text) {
  return `Rewrite this draft prompt:\n\n${text}`;
}

/** 按输入长度估算输出 token 预算：至少 512，最多 4096 */
export function enhanceMaxTokens(text) {
  const length = typeof text === "string" ? text.length : 0;
  return Math.min(4096, Math.max(512, length * 2));
}

/** 清理模型返回的增强结果：去整体代码围栏、引导前缀与配对引号；空内容返回 null */
export function cleanEnhancedPrompt(raw) {
  let text = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) return null;
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text);
  if (fenced) {
    const inner = fenced[1].trim();
    if (!inner) return null;
    text = inner;
  }
  text = text.replace(
    /^(?:\*\*)?(?:enhanced|improved|optimized|rewritten|polished)\s+prompt(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*/i,
    "",
  );
  text = text.replace(
    /^(?:\*\*)?(?:增强后的提示词|优化后的提示词|改写后的提示词|增强结果)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*/,
    "",
  );
  const pairs = [
    ["\"", "\""],
    ["'", "'"],
    ["“", "”"],
    ["「", "」"],
  ];
  for (const [open, close] of pairs) {
    if (text.length > open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(open.length, text.length - close.length);
      if (!inner.includes(open) && !inner.includes(close)) text = inner.trim();
      break;
    }
  }
  text = text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}
