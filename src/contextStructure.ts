import type { RawBlock, RawEntry, RawMessage } from "./types";

export type ContextCategoryKey = "sys" | "tool" | "file" | "result" | "turn" | "summary";

export interface ContextCategory {
  key: ContextCategoryKey;
  tokens: number;
  pct: number;
}

export interface ContextStructureItem {
  id: string;
  type: ContextCategoryKey;
  name: string;
  /** 由界面本地化的特殊项：系统提示余项 / 压缩摘要 / 分支摘要 / 图片 / 轮次 */
  special?: "system" | "compaction" | "branch" | "image" | "turn";
  turnIndex?: number;
  /** 完整路径或补充说明，用于 title 提示 */
  detail?: string;
  /** 列表右侧小标签：次数等 */
  tag?: string;
  /** 列表左侧 kind 标签（工具名 / turn / file / summary 等） */
  kind?: string;
  /** 展开后的预览文本片段 */
  preview?: string;
  tokens: number;
  /** 点击定位到该条消息 */
  entryId?: string;
}

export interface ContextStructureTurn {
  index: number;
  tokens: number;
  entryId?: string;
}

export interface ContextStructureCache {
  hitPct: number;
  cached: number;
  fresh: number;
  /** 新增输入（不含缓存读取与缓存写入） */
  input: number;
  cacheWrite: number;
}

export interface ContextUsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: number;
}

export interface ContextStructure {
  /** 当前占用（优先采用传入的精确值，否则用 entries 估算） */
  totalTokens: number;
  /** 由 entries 内容估算得到的合计（不含系统提示词差值） */
  estimatedTokens: number;
  categories: ContextCategory[];
  items: ContextStructureItem[];
  turns: ContextStructureTurn[];
  /** 每次请求的上下文大小序列（最多 48 个点） */
  trend: number[];
  /** 请求数（按带 usage 的 assistant 消息统计） */
  requestCount: number;
  /** 最近一次请求的提示词缓存命中情况 */
  cache: ContextStructureCache | null;
  /** 当前分支 entries 的 assistant usage 汇总（查看历史分支时作为累计数据来源） */
  usage: ContextUsageTotals | null;
}

const CATEGORY_KEYS: ContextCategoryKey[] = ["sys", "tool", "file", "result", "turn", "summary"];
const CHARS_PER_TOKEN = 4;
const IMAGE_CHARS = 4800;
const COMPACTION_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTION_SUFFIX = "\n</summary>";
// 与 pi 的 branchSummary 消息前缀/后缀保持一致
const BRANCH_SUMMARY_PREFIX =
  "The following is a summary of a branch that this conversation came back from:\n\n<summary>\n";
const BRANCH_SUMMARY_SUFFIX = "</summary>";
const FILE_REF_RE = /<file name="([^"]*)">\n?[\s\S]*?\n?<\/file>\s*/g;

export function fmtTokens(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

export function fmtCost(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "$0.00";
  if (n < 0.0001) return "<$0.0001";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}) ?? "";
  } catch {
    return "";
  }
}

function toTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / CHARS_PER_TOKEN) : 0;
}

function blockChars(block: RawBlock): number {
  if (!block || typeof block !== "object") return 0;
  if (block.type === "text" && block.text) return block.text.length;
  if (block.type === "thinking" && block.thinking) return block.thinking.length;
  if (block.type === "image") return IMAGE_CHARS;
  if (block.type === "toolCall") return (block.name ?? "").length + safeJson(block.arguments).length;
  return 0;
}

function contentChars(content: string | RawBlock[] | undefined): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let n = 0;
  for (const b of content) n += blockChars(b);
  return n;
}

function entryEstimateTokens(entry: RawEntry): number {
  if (entry.type === "message") {
    const m = entry.message;
    if (!m || m.role === "system") return 0;
    if (m.role === "bashExecution") {
      return toTokens((m.command ?? "").length + (m.output ?? "").length);
    }
    return toTokens(contentChars(m.content));
  }
  if (entry.type === "custom_message") return toTokens(contentChars(entry.content));
  if (entry.type === "branch_summary") {
    return typeof entry.summary === "string" ? toTokens(entry.summary.length + 120) : 0;
  }
  return 0;
}

function baseName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return (idx >= 0 ? trimmed.slice(idx + 1) : trimmed) || path.trim() || "file";
}

/** 解析 pi 的 context_edit 条目：replacement=null 表示从上下文移除目标条目，否则替换其 content */
function parseEditReplacement(
  entry: RawEntry,
): { removed: boolean; content?: string | RawBlock[] } | null {
  if (entry.type !== "context_edit") return null;
  if (entry.replacement === null) return { removed: true };
  if (entry.replacement && typeof entry.replacement === "object" && "content" in entry.replacement) {
    const content = (entry.replacement as { content?: unknown }).content;
    if (typeof content === "string") return { removed: false, content };
    if (Array.isArray(content)) return { removed: false, content: content as RawBlock[] };
  }
  return null;
}

function previewText(content: string | RawBlock[] | undefined, max = 240): string {
  if (typeof content === "string") return content.trim().slice(0, max);
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n")
    .trim()
    .slice(0, max);
}

/** 用户消息预览：剥离 <file> 展开内容，只保留 @文件名 */
function userMessagePreview(content: string | RawBlock[] | undefined): string {
  const raw =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter((b) => b?.type === "text" && typeof b.text === "string")
            .map((b) => b.text)
            .join("\n")
        : "";
  const withoutFiles = raw
    .replace(/<file name="([^"]*)">\n?[\s\S]*?\n?<\/file>\s*/g, (_m, name: string) => `@${name} `)
    .replace(/\s+/g, " ")
    .trim();
  return withoutFiles.slice(0, 200);
}

/** 工具调用参数摘要（与消息流工具卡保持同一套规则） */
function summarizeArgs(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  const preferred = ["command", "path", "file_path", "filePath", "pattern", "title", "description", "query", "url"];
  for (const key of preferred) {
    const v = args[key];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 60);
  }
  for (const key of Object.keys(args)) {
    const v = args[key];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 60);
  }
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  return keys.slice(0, 2).map((k) => `${k}=${String(args[k]).slice(0, 24)}`).join(" ");
}

interface Agg {
  tokens: number;
  count: number;
  bestTokens: number;
  entryId?: string;
}

function addAgg(map: Map<string, Agg>, key: string, tokens: number, entryId?: string) {
  if (!key) return;
  const cur = map.get(key) ?? { tokens: 0, count: 0, bestTokens: 0 };
  cur.tokens += tokens;
  cur.count += 1;
  if (tokens > cur.bestTokens || !cur.entryId) {
    cur.bestTokens = tokens;
    if (entryId) cur.entryId = entryId;
  }
  map.set(key, cur);
}

interface MutableTurn {
  index: number;
  tokens: number;
  entryId?: string;
  preview?: string;
}

/** 计算最新 compaction 之后真正留在上下文中的条目，以及摘要本身的估算 token */
function effectiveChain(entries: RawEntry[]): {
  chain: RawEntry[];
  summaryTokens: number;
  compactionEntryId?: string;
} {
  let ci = -1;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]?.type === "compaction") {
      ci = i;
      break;
    }
  }
  if (ci < 0) return { chain: entries, summaryTokens: 0 };
  const comp = entries[ci];
  const summary = typeof comp.summary === "string" ? comp.summary : "";
  const summaryTokens = toTokens(COMPACTION_PREFIX.length + summary.length + COMPACTION_SUFFIX.length);
  let kept: RawEntry[] = [];
  if (comp.firstKeptEntryId) {
    const start = entries.findIndex((e) => e.id === comp.firstKeptEntryId);
    if (start >= 0 && start < ci) kept = entries.slice(start, ci);
  }
  return {
    chain: [...kept, ...entries.slice(ci + 1)],
    summaryTokens,
    compactionEntryId: comp.id,
  };
}

function downsample(values: number[], maxPoints: number): number[] {
  if (values.length <= maxPoints) return values.slice();
  const out: number[] = [];
  const step = (values.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) out.push(values[Math.round(i * step)]);
  return out;
}

/**
 * 把当前会话分支的 entries 归类为上下文占用结构（全部为估算）：
 * - sys：系统提示词与工具定义等不可见固定开销 = 精确占用 - 可见内容估算（不小于 0）
 * - tool：assistant 的 toolCall 入参
 * - file：用户消息里的 <file> 引用与图片
 * - result：toolResult / bashExecution 的工具输出
 * - turn：按 user 消息划分的轮次内容（文本、thinking、自定义消息、分支摘要、压缩摘要）
 */
export function buildContextStructure(
  entries: RawEntry[],
  opts: { tokens?: number | null } = {},
): ContextStructure {
  const emptyCategories = (): ContextCategory[] =>
    CATEGORY_KEYS.map((key) => ({ key, tokens: 0, pct: 0 }));
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      totalTokens: 0,
      estimatedTokens: 0,
      categories: emptyCategories(),
      items: [],
      turns: [],
      trend: [],
      requestCount: 0,
      cache: null,
      usage: null,
    };
  }

  const { chain, summaryTokens: compactionSummaryTokens, compactionEntryId } = effectiveChain(entries);

  // pi 的 context_edit：对同一 targetId 后写覆盖；replacement=null 表示该条目不再进入上下文
  const edits = new Map<string, { removed: boolean; content?: string | RawBlock[] }>();
  for (const entry of chain) {
    if (!entry || entry.type !== "context_edit" || !entry.targetId) continue;
    const parsed = parseEditReplacement(entry);
    if (parsed) edits.set(entry.targetId, parsed);
  }
  const branchSummaries: { entryId?: string; tokens: number; detail?: string; text: string }[] = [];
  const toolCalls = new Map<string, Agg>();
  const toolResults = new Map<string, Agg>();
  const fileRefs = new Map<string, Agg>();
  const images: Agg = { tokens: 0, count: 0, bestTokens: 0 };
  const turns: MutableTurn[] = [];
  let currentTurn: MutableTurn | null = null;
  // 具体内容项（用于「占用最多的内容」列表：单条工具输出/工具调用/轮次/文件/摘要）
  const concrete: ContextStructureItem[] = [];
  const pendingCalls = new Map<string, string>();

  const startTurn = (entryId?: string): MutableTurn => {
    const turn: MutableTurn = { index: turns.length + 1, tokens: 0, ...(entryId ? { entryId } : {}) };
    turns.push(turn);
    currentTurn = turn;
    return turn;
  };
  const ensureTurn = (entryId?: string): MutableTurn => {
    if (currentTurn) {
      if (!currentTurn.entryId && entryId) currentTurn.entryId = entryId;
      return currentTurn;
    }
    return startTurn(entryId);
  };

  const addUserText = (text: string, entryId: string | undefined, turn: MutableTurn) => {
    let consumed = 0;
    FILE_REF_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = FILE_REF_RE.exec(text)) !== null) {
      const fileName = (match[1] ?? "").trim() || "file";
      addAgg(fileRefs, fileName, toTokens(match[0].length), entryId);
      consumed += match[0].length;
    }
    const rest = text.length - consumed;
    if (rest > 0) turn.tokens += toTokens(rest);
  };

  for (const entry of chain) {
    if (!entry || entry.type === "label" || entry.type === "context_edit") continue;
    const edit = entry.id ? edits.get(entry.id) : undefined;
    if (edit?.removed) continue;

    if (entry.type === "custom_message") {
      const turn = ensureTurn(entry.id);
      const content = edit?.content !== undefined ? edit.content : entry.content;
      turn.tokens += toTokens(contentChars(content));
      continue;
    }
    if (entry.type === "branch_summary") {
      const text = typeof entry.summary === "string" ? entry.summary : "";
      const tokens = toTokens(BRANCH_SUMMARY_PREFIX.length + text.length + BRANCH_SUMMARY_SUFFIX.length);
      if (tokens > 0) {
        branchSummaries.push({
          ...(entry.id ? { entryId: entry.id } : {}),
          tokens,
          ...(text ? { detail: text.slice(0, 160) } : {}),
          text,
        });
      }
      continue;
    }
    if (entry.type !== "message" || !entry.message) continue;
    const original = entry.message;
    // context_edit 只替换目标消息的 content，角色与其它元数据不变（与 pi 的 projectContextEntry 一致）
    const msg: RawMessage = edit?.content !== undefined ? { ...original, content: edit.content } : original;

    if (msg.role === "user") {
      const turn = startTurn(entry.id);
      turn.preview = userMessagePreview(msg.content);
      if (typeof msg.content === "string") {
        addUserText(msg.content, entry.id, turn);
      } else if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (!b) continue;
          if (b.type === "text" && b.text) addUserText(b.text, entry.id, turn);
          else if (b.type === "image") {
            images.tokens += toTokens(IMAGE_CHARS);
            images.count += 1;
            if (entry.id && !images.entryId) images.entryId = entry.id;
          }
        }
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (typeof msg.content === "string" && msg.content) {
        const turn = ensureTurn(entry.id);
        turn.tokens += toTokens(msg.content.length);
      }
      for (const b of Array.isArray(msg.content) ? msg.content : []) {
        if (!b) continue;
        if (b.type === "text" && b.text) {
          ensureTurn(entry.id).tokens += toTokens(b.text.length);
        } else if (b.type === "thinking" && b.thinking) {
          ensureTurn(entry.id).tokens += toTokens(b.thinking.length);
        } else if (b.type === "toolCall") {
          const name = b.name || "tool";
          const callTokens = toTokens((b.name ?? "").length + safeJson(b.arguments).length);
          addAgg(toolCalls, name, callTokens, entry.id);
          const callArgs = summarizeArgs(b.arguments);
          if (b.id) pendingCalls.set(b.id, callArgs || name);
          if (callTokens > 0) {
            concrete.push({
              id: `tool:${entry.id ?? "e"}:${b.id ?? concrete.length}`,
              type: "tool",
              kind: name,
              name: callArgs || name,
              tokens: callTokens,
              ...(entry.id ? { entryId: entry.id } : {}),
              preview: safeJson(b.arguments).slice(0, 240),
            });
          }
        }
      }
      continue;
    }

    if (msg.role === "bashExecution") {
      const chars = (msg.command ?? "").length + (msg.output ?? "").length;
      const tokens = toTokens(chars);
      addAgg(toolResults, "bash", tokens, entry.id);
      if (tokens > 0) {
        concrete.push({
          id: `result:${entry.id ?? concrete.length}`,
          type: "result",
          kind: "bash",
          name: msg.command || "bash",
          tokens,
          ...(entry.id ? { entryId: entry.id } : {}),
          preview: (msg.output ?? "").trim().slice(0, 240) || (msg.command ?? ""),
        });
      }
      continue;
    }

    if (msg.role === "toolResult") {
      const chars = contentChars(msg.content);
      const tokens = toTokens(chars);
      const toolName = msg.toolName || (msg.command ? "bash" : "") || "result";
      addAgg(toolResults, toolName, tokens, entry.id);
      if (tokens > 0) {
        const callSummary = msg.toolCallId ? pendingCalls.get(msg.toolCallId) : undefined;
        concrete.push({
          id: `result:${entry.id ?? concrete.length}`,
          type: "result",
          kind: toolName,
          name: callSummary || toolName,
          tokens,
          ...(entry.id ? { entryId: entry.id } : {}),
          preview: previewText(msg.content) || callSummary || "",
        });
      }
    }
  }

  let toolCallTotal = 0;
  for (const v of toolCalls.values()) toolCallTotal += v.tokens;
  let toolResultTotal = 0;
  for (const v of toolResults.values()) toolResultTotal += v.tokens;
  let fileTotal = images.tokens;
  for (const v of fileRefs.values()) fileTotal += v.tokens;
  let turnTotal = 0;
  for (const t of turns) turnTotal += t.tokens;
  let summaryTotal = compactionSummaryTokens;
  for (const s of branchSummaries) summaryTotal += s.tokens;

  const estimatedTokens = toolCallTotal + toolResultTotal + fileTotal + turnTotal + summaryTotal;
  const givenTokens = typeof opts.tokens === "number" && opts.tokens > 0 ? opts.tokens : null;
  const totalTokens = givenTokens ?? estimatedTokens;
  const sysTokens = Math.max(0, totalTokens - estimatedTokens);
  const totalAll = sysTokens + estimatedTokens;
  const pctOf = (n: number) => (totalAll > 0 ? (n / totalAll) * 100 : 0);

  const categories: ContextCategory[] = [
    { key: "sys", tokens: sysTokens, pct: pctOf(sysTokens) },
    { key: "tool", tokens: toolCallTotal, pct: pctOf(toolCallTotal) },
    { key: "file", tokens: fileTotal, pct: pctOf(fileTotal) },
    { key: "result", tokens: toolResultTotal, pct: pctOf(toolResultTotal) },
    { key: "turn", tokens: turnTotal, pct: pctOf(turnTotal) },
    { key: "summary", tokens: summaryTotal, pct: pctOf(summaryTotal) },
  ];

  // ---------- 占用最多的内容（具体条目，按 token 降序） ----------
  if (images.count > 0 && images.tokens > 0) {
    concrete.push({
      id: "file:__image__",
      type: "file",
      kind: "image",
      name: "images",
      special: "image",
      tokens: images.tokens,
      ...(images.entryId ? { entryId: images.entryId } : {}),
    });
  }
  for (const [fileName, agg] of fileRefs) {
    if (agg.tokens <= 0) continue;
    concrete.push({
      id: `file:${fileName}`,
      type: "file",
      kind: "file",
      name: baseName(fileName),
      detail: fileName,
      tokens: agg.tokens,
      ...(agg.entryId ? { entryId: agg.entryId } : {}),
      preview: `@${fileName}${agg.count > 1 ? ` · ×${agg.count}` : ""}`,
    });
  }
  if (compactionSummaryTokens > 0) {
    const compactionEntry = compactionEntryId
      ? entries.find((e) => e.id === compactionEntryId)
      : undefined;
    const summaryText = typeof compactionEntry?.summary === "string" ? compactionEntry.summary : "";
    concrete.push({
      id: "summary:compaction",
      type: "summary",
      kind: "summary",
      name: "compaction",
      special: "compaction",
      tokens: compactionSummaryTokens,
      ...(compactionEntryId ? { entryId: compactionEntryId } : {}),
      preview: summaryText.slice(0, 240),
    });
  }
  branchSummaries.forEach((summary, index) => {
    concrete.push({
      id: `summary:branch:${summary.entryId ?? index}`,
      type: "summary",
      kind: "summary",
      name: "branch",
      special: "branch",
      tokens: summary.tokens,
      ...(summary.entryId ? { entryId: summary.entryId } : {}),
      preview: summary.text.slice(0, 240),
    });
  });
  for (const turn of turns) {
    if (turn.tokens <= 0) continue;
    concrete.push({
      id: `turn:${turn.index}`,
      type: "turn",
      kind: "turn",
      name: "turn",
      special: "turn",
      turnIndex: turn.index,
      tokens: turn.tokens,
      ...(turn.entryId ? { entryId: turn.entryId } : {}),
      ...(turn.preview ? { preview: turn.preview } : {}),
    });
  }
  const items = concrete.filter((item) => item.tokens > 0).sort((a, b) => b.tokens - a.tokens);

  // ---------- 趋势、缓存与分支 usage 汇总 ----------
  const rawTrend: number[] = [];
  let requestCount = 0;
  let cache: ContextStructureCache | null = null;
  const usageTotals: ContextUsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
  };
  let hasUsage = false;
  for (const entry of entries) {
    if (!entry || entry.type !== "message" || !entry.message || entry.message.role !== "assistant") continue;
    const msg = entry.message;
    const usage = msg.usage;
    if (usage) {
      hasUsage = true;
      const total =
        usage.totalTokens ?? (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
      usageTotals.input += usage.input ?? 0;
      usageTotals.output += usage.output ?? 0;
      usageTotals.cacheRead += usage.cacheRead ?? 0;
      usageTotals.cacheWrite += usage.cacheWrite ?? 0;
      usageTotals.totalTokens += total;
      usageTotals.cost += usage.cost?.total ?? 0;
    }
    if (msg.stopReason === "aborted" || msg.stopReason === "error") continue;
    if (!usage) continue;
    const prompt = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    if (prompt > 0) {
      rawTrend.push(prompt);
      requestCount += 1;
    }
    const cached = usage.cacheRead ?? 0;
    const fresh = (usage.input ?? 0) + (usage.cacheWrite ?? 0);
    const denom = cached + fresh;
    if (denom > 0) {
      cache = {
        hitPct: (cached / denom) * 100,
        cached,
        fresh,
        input: usage.input ?? 0,
        cacheWrite: usage.cacheWrite ?? 0,
      };
    }
  }
  if (rawTrend.length === 0) {
    // 没有 usage 数据时退回按有效上下文顺序累计估算
    let acc = compactionSummaryTokens;
    for (const entry of chain) {
      if (!entry || entry.type === "label") continue;
      acc += entryEstimateTokens(entry);
      if (entry.type === "message" && entry.message?.role === "assistant") rawTrend.push(acc);
    }
    if (rawTrend.length > 0) requestCount = rawTrend.length;
  }

  return {
    totalTokens,
    estimatedTokens,
    categories,
    items,
    turns: turns.map((t) => ({
      index: t.index,
      tokens: t.tokens,
      ...(t.entryId ? { entryId: t.entryId } : {}),
    })),
    trend: downsample(rawTrend, 48),
    requestCount,
    cache,
    usage: hasUsage ? usageTotals : null,
  };
}
