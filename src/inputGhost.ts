// 输入框历史输入灰字续写（ghost text）纯逻辑：从历史 prompt 与 pi-memory 记忆条目中挑选续写候选。
export type InputHistorySource = "history" | "memory";

export interface InputHistoryEntry {
  text: string;
  cwd?: string | null;
  ts?: number;
  /** 候选来源：缺省视为历史输入；memory 表示来自 pi-memory 记忆文件 */
  source?: InputHistorySource;
}

export interface GhostOptions {
  /** 当前会话 cwd：同一项目的输入优先于全局历史 */
  cwd?: string | null;
  /** 触发提示的最小输入长度（trim 后字符数） */
  minChars?: number;
  /** 候选最大长度，超长文本不作为内联续写 */
  maxChars?: number;
}

export const GHOST_MIN_CHARS = 2;
export const GHOST_MAX_CHARS = 160;

function usableText(text: string, maxChars: number): boolean {
  if (text.length > maxChars) return false;
  return !text.includes("\n") && !text.includes("\r");
}

// 续写候选优先级：同 cwd 历史 > 全局历史 > 记忆前缀 > 记忆词首
const TIER_HISTORY_CWD = 0;
const TIER_HISTORY_GLOBAL = 1;
const TIER_MEMORY_PREFIX = 2;
const TIER_MEMORY_WORD = 3;

function isWordStart(text: string, index: number): boolean {
  if (index <= 0) return true;
  return !/[\p{L}\p{N}_]/u.test(text[index - 1] ?? "");
}

interface EntryMatch {
  suffix: string;
  memory: boolean;
  memoryPrefix: boolean;
}

/** 计算一条候选的续写匹配：历史输入只接受前缀，记忆条目额外允许词首命中 */
function matchEntry(
  value: string,
  lowerValue: string,
  entry: InputHistoryEntry,
  maxChars: number,
): EntryMatch | null {
  const text = entry?.text;
  if (typeof text !== "string") return null;
  if (text.length <= value.length || !usableText(text, maxChars)) return null;
  const memory = entry.source === "memory";
  const lowerText = text.toLowerCase();
  if (lowerText.startsWith(lowerValue)) {
    return { suffix: text.slice(value.length), memory, memoryPrefix: memory };
  }
  if (!memory) return null;
  // 记忆条目：允许当前输入命中某个词的开头，把该词起余下内容作为续写
  let from = 0;
  while (from < lowerText.length) {
    const idx = lowerText.indexOf(lowerValue, from);
    if (idx <= 0) break;
    if (isWordStart(text, idx) && text.length > idx + value.length) {
      const suffix = text.slice(idx + value.length);
      if (suffix) return { suffix, memory, memoryPrefix: false };
    }
    from = idx + 1;
  }
  return null;
}

interface GhostMatch {
  entry: InputHistoryEntry;
  suffix: string;
  tier: number;
  ts: number;
}

function betterMatch(candidate: GhostMatch, current: GhostMatch | null): boolean {
  if (!current) return true;
  if (candidate.tier !== current.tier) return candidate.tier < current.tier;
  if (candidate.ts !== current.ts) return candidate.ts > current.ts;
  if (candidate.suffix.length !== current.suffix.length) return candidate.suffix.length < current.suffix.length;
  return candidate.entry.text.length < current.entry.text.length;
}

/** 在候选列表中挑选最佳续写条目；无可匹配项时返回 null */
export function pickGhostCandidate(
  value: string,
  entries: readonly InputHistoryEntry[],
  options: GhostOptions = {},
): InputHistoryEntry | null {
  return pickGhostMatch(value, entries, options)?.entry ?? null;
}

function pickGhostMatch(
  value: string,
  entries: readonly InputHistoryEntry[],
  options: GhostOptions = {},
): GhostMatch | null {
  const minChars = options.minChars ?? GHOST_MIN_CHARS;
  const maxChars = options.maxChars ?? GHOST_MAX_CHARS;
  if (!value || value.trim().length < minChars) return null;
  // 以空白结尾（刚敲完一个词/换行）时不提示，避免干扰下一段输入
  if (/\s$/.test(value)) return null;

  const cwd = options.cwd ?? null;
  const lowerValue = value.toLowerCase();
  let best: GhostMatch | null = null;

  for (const entry of entries) {
    const matched = matchEntry(value, lowerValue, entry, maxChars);
    if (!matched) continue;
    const sameCwd = Boolean(cwd && entry.cwd === cwd);
    const tier = matched.memory
      ? matched.memoryPrefix
        ? TIER_MEMORY_PREFIX
        : TIER_MEMORY_WORD
      : sameCwd
        ? TIER_HISTORY_CWD
        : TIER_HISTORY_GLOBAL;
    const ts = typeof entry.ts === "number" && Number.isFinite(entry.ts) ? entry.ts : 0;
    const candidate: GhostMatch = { entry, suffix: matched.suffix, tier, ts };
    if (betterMatch(candidate, best)) best = candidate;
  }
  return best;
}

/** 计算光标后应显示的灰字后缀（不包含当前输入）；无建议时返回 null */
export function computeGhostSuffix(
  value: string,
  entries: readonly InputHistoryEntry[],
  options: GhostOptions = {},
): string | null {
  return pickGhostMatch(value, entries, options)?.suffix ?? null;
}

/** 判断候选文本是否值得记入本地历史（与后端过滤规则一致） */
export function isGhostHistoryText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed !== text) return false;
  if (trimmed.length < GHOST_MIN_CHARS || trimmed.length > GHOST_MAX_CHARS) return false;
  return !trimmed.includes("\n") && !trimmed.includes("\r");
}
