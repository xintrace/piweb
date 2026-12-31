/**
 * 会话标题重新生成：纯函数与配置解析，便于单测；模型调用由 server.mjs 路由完成。
 * 行为尽量与 pi 的 session-naming 保持一致（默认 thinkingLevel=minimal）。
 */

export const TITLE_SYSTEM_PROMPT =
  "Generate a concise title for a coding-agent chat session. Return only the title, with no quotes or punctuation wrapper. Use the same language as the conversation.";

export const TITLE_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export const DEFAULT_TITLE_THINKING_LEVEL = "minimal";

/** 标题很短，但推理模型会先消耗思考 token，预算过小会导致只返回思考、正文为空 */
export const DEFAULT_TITLE_MAX_TOKENS = 256;

export const MAX_TITLE_MAX_TOKENS = 1024;

export const DEFAULT_TITLE_TIMEOUT_MS = 10_000;

const MAX_TITLE_TIMEOUT_MS = 60_000;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 合并文件配置与环境变量覆盖：非法字段忽略并回退到文件配置或默认值 */
export function resolveSessionNamingConfig(fileConfig, envConfig) {
  const file = isPlainObject(fileConfig) ? fileConfig : {};
  const env = isPlainObject(envConfig) ? envConfig : {};
  const pick = (key, isValid) => {
    if (isValid(env[key])) return env[key];
    if (isValid(file[key])) return file[key];
    return undefined;
  };
  const model = pick("model", (v) => typeof v === "string" && /^[^/\s]+\/\S+$/.test(v));
  const maxTokens = pick("maxTokens", (v) => Number.isInteger(v) && v > 0);
  const thinkingLevel = pick(
    "thinkingLevel",
    (v) => typeof v === "string" && TITLE_THINKING_LEVELS.includes(v),
  );
  const timeoutMs = pick("timeoutMs", (v) => Number.isInteger(v) && v > 0);
  return {
    model: model ?? null,
    maxTokens: maxTokens !== undefined ? Math.min(maxTokens, MAX_TITLE_MAX_TOKENS) : DEFAULT_TITLE_MAX_TOKENS,
    thinkingLevel: thinkingLevel ?? DEFAULT_TITLE_THINKING_LEVEL,
    timeoutMs: timeoutMs !== undefined ? Math.min(timeoutMs, MAX_TITLE_TIMEOUT_MS) : DEFAULT_TITLE_TIMEOUT_MS,
  };
}

/** 清理模型返回的标题：跳过前导空行取首个非空行，去前缀/引号、限制长度 */
export function cleanGeneratedTitle(value) {
  const lines = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const firstLine = lines[0] ?? "";
  const title = firstLine
    .replace(/^\s*(title|session title|标题|会话标题)\s*[:：]\s*/i, "")
    .replace(/^\s*["'`“”‘’《》【】]+|[\s"'`“”‘’《》【】]+$/g, "")
    .replace(/[\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return title || null;
}
