// 从 pi 会话 JSONL 与 pi-memory 记忆文件中提取输入候选，供输入框灰字续写（ghost text）使用。
// 会话文件按 mtime/size 增量刷新：只解析新增或变化的会话文件；pi-memory 记忆目录自动检测，存在则接入。
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** 少于该长度的输入不进入候选，避免单字提示噪音 */
export const INPUT_HISTORY_MIN_CHARS = 2;
/** 超过该长度的输入不作为内联续写候选（整段粘贴/长文不适合灰字提示） */
export const INPUT_HISTORY_MAX_CHARS = 160;
/** 返回给前端的候选上限（按最近使用排序） */
export const INPUT_HISTORY_MAX_ENTRIES = 4000;
/** pi-memory 记忆条目上限（近期/关键条目优先） */
export const MEMORY_MAX_ENTRIES = 1500;
/** 最多读取的 daily 日志文件数（按日期倒序取最近的） */
export const MEMORY_MAX_DAILY_FILES = 14;

// pi 在发送前注入到用户消息里的上下文块：@ 文件引用展开、/skill 展开、图片占位
const FILE_BLOCK_RE = /<file name="[^"]*">[\s\S]*?<\/file>\s*/g;
const SKILL_BLOCK_RE = /<skill name="[^"]*"[^>]*>[\s\S]*?<\/skill>\s*/g;
const IMAGE_MARKER_RE = /\[Image:[^\]]*\]/g;
const INJECTED_TAG_RE = /<(system-reminder|system|context)[^>]*>[\s\S]*?<\/\1>\s*/gi;

/** 去掉 pi 注入的上下文块，只保留用户真正输入的文字 */
export function cleanUserPromptText(raw) {
  if (typeof raw !== "string" || !raw) return "";
  return raw
    .replace(FILE_BLOCK_RE, "")
    .replace(SKILL_BLOCK_RE, "")
    .replace(IMAGE_MARKER_RE, "")
    .replace(INJECTED_TAG_RE, "")
    .trim();
}

/** 判断文本是否适合作为内联续写候选（单行、长度在阈值内） */
export function isGhostCandidateText(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (trimmed.length < INPUT_HISTORY_MIN_CHARS || trimmed.length > INPUT_HISTORY_MAX_CHARS) return false;
  if (trimmed.includes("\n") || trimmed.includes("\r")) return false;
  return true;
}

function parseEntryTimestamp(entry, fallbackTs) {
  const ts = typeof entry?.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
  if (Number.isFinite(ts)) return ts;
  const msgTs = entry?.message?.timestamp;
  if (typeof msgTs === "number" && Number.isFinite(msgTs)) return msgTs;
  return fallbackTs;
}

/**
 * 从单个 session JSONL 文本中提取用户输入条目。
 * 返回 [{ text, cwd, ts }]，已剔除注入块、多行/过长文本。
 */
export function extractPromptEntries(rawText, { cwd = null, fallbackTs = 0 } = {}) {
  const out = [];
  if (typeof rawText !== "string" || !rawText) return out;
  let sessionCwd = cwd;
  for (const line of rawText.split("\n")) {
    if (!line) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!e || typeof e !== "object") continue;
    if (e.type === "session") {
      if (typeof e.cwd === "string" && e.cwd) sessionCwd = e.cwd;
      continue;
    }
    if (e.type !== "message" || e.message?.role !== "user") continue;
    const content = e.message.content;
    let raw = "";
    if (typeof content === "string") raw = content;
    else if (Array.isArray(content)) {
      raw = content
        .filter((b) => b && b.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n");
    }
    if (!raw || !raw.trim()) continue;
    const text = cleanUserPromptText(raw);
    if (!isGhostCandidateText(text)) continue;
    out.push({ text, cwd: sessionCwd, ts: parseEntryTimestamp(e, fallbackTs) });
  }
  return out;
}

/**
 * pi-memory 记忆目录：与 pi-memory 扩展的 resolveMemoryDir 保持一致
 * （PI_MEMORY_DIR 优先，默认 ~/.pi/agent/memory）。
 */
export function resolveDefaultMemoryDir(env = process.env) {
  if (env.PI_MEMORY_DIR) return env.PI_MEMORY_DIR;
  const home = env.HOME ?? env.USERPROFILE ?? homedir();
  return join(home, ".pi", "agent", "memory");
}

const MEMORY_HEADING_RE = /^#{1,6}\s+/;
const MEMORY_LIST_RE = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const MEMORY_RULE_RE = /^(?:[-*_]{3,}|\*\*\*)$/;
const MEMORY_TAG_LINE_RE = /^(?:#[\p{L}\p{N}_-]+\s+)+/u;
const MEMORY_TRAILING_TAG_RE = /(?:\s+#[A-Za-z][\w-]*)+$/;

/** 清理一行 pi-memory 记忆：去掉 markdown 列表/标题/标签/链接标记，返回可读句子或空串 */
export function cleanMemoryLine(rawLine) {
  if (typeof rawLine !== "string") return "";
  let text = rawLine.trim();
  if (!text) return "";
  if (text.startsWith("<!--")) return "";
  if (MEMORY_HEADING_RE.test(text)) return "";
  if (MEMORY_RULE_RE.test(text)) return "";
  // 表格行不适合作为内联续写候选
  if (text.startsWith("|")) return "";
  text = text.replace(MEMORY_LIST_RE, "").replace(/^>\s*/, "").trim();
  // pi-memory 双向链接 [[slug]] 与行内 markdown 标记
  text = text.replace(/\[\[[^\]]*\]\]\s*/g, "");
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  // 行首连续 #tag（如 #preference / #decision）与行尾 #tag
  text = text.replace(MEMORY_TAG_LINE_RE, "");
  text = text.replace(MEMORY_TRAILING_TAG_RE, "");
  return text.trim();
}

/** 从 pi-memory 记忆文件（MEMORY.md / SCRATCHPAD.md / daily）抽取一行一条候选 */
export function extractMemoryEntries(rawText, { ts = 0 } = {}) {
  const out = [];
  if (typeof rawText !== "string" || !rawText) return out;
  let inFence = false;
  for (const rawLine of rawText.split("\n")) {
    if (rawLine.trim().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const text = cleanMemoryLine(rawLine);
    if (!isGhostCandidateText(text)) continue;
    out.push({ text, cwd: null, ts, source: "memory" });
  }
  return out;
}

/**
 * pi-memory 数据源：每次 refresh 检测记忆目录是否存在并只重读变化文件，
 * 未安装 pi-memory（目录不存在）时返回空列表。
 */
export function createMemorySource({ memoryDir } = {}) {
  const dir = memoryDir ?? resolveDefaultMemoryDir();
  let files = new Map();
  let entries = [];
  let available = false;

  async function refresh() {
    let dirStat = null;
    try {
      dirStat = await stat(dir);
    } catch {
      // 未安装/未初始化 pi-memory
    }
    if (!dirStat || !dirStat.isDirectory()) {
      available = false;
      files = new Map();
      entries = [];
      return;
    }
    available = true;
    const targets = [join(dir, "MEMORY.md"), join(dir, "SCRATCHPAD.md")];
    const dailyDir = join(dir, "daily");
    const dailyNames = (await readdir(dailyDir).catch(() => []))
      .filter((name) => name.endsWith(".md"))
      .sort()
      .reverse()
      .slice(0, MEMORY_MAX_DAILY_FILES);
    for (const name of dailyNames) targets.push(join(dailyDir, name));

    const nextFiles = new Map();
    for (const file of targets) {
      let st;
      try {
        st = await stat(file);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      const prev = files.get(file);
      if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
        nextFiles.set(file, prev);
        continue;
      }
      let raw = "";
      try {
        raw = await readFile(file, "utf8");
      } catch {
        if (prev) nextFiles.set(file, prev);
        continue;
      }
      nextFiles.set(file, {
        mtimeMs: st.mtimeMs,
        size: st.size,
        entries: extractMemoryEntries(raw, { ts: st.mtimeMs }),
      });
    }
    files = nextFiles;

    // 关键文件（MEMORY → SCRATCHPAD）与最近 daily 优先，去重并限制总量
    const merged = [];
    const seen = new Set();
    for (const file of targets) {
      const f = files.get(file);
      if (!f) continue;
      for (const ent of f.entries) {
        if (seen.has(ent.text)) continue;
        seen.add(ent.text);
        merged.push(ent);
        if (merged.length >= MEMORY_MAX_ENTRIES) break;
      }
      if (merged.length >= MEMORY_MAX_ENTRIES) break;
    }
    entries = merged;
  }

  return {
    refresh,
    entries: () => entries,
    isAvailable: () => available,
  };
}

/**
 * 会话历史输入服务（含 pi-memory 记忆源）：懒加载扫描 sessionsRoot 下所有会话 JSONL 文件。
 * 每次 list() 只 stat 文件，未变化的文件复用上次解析结果。
 */
export function createInputHistoryService({ sessionsRoot, memoryDir, maxEntries = INPUT_HISTORY_MAX_ENTRIES } = {}) {
  if (!sessionsRoot) throw new Error("sessionsRoot is required");
  let files = new Map();
  let entries = [];
  let ready = false;
  let scanning = null;
  const memory = createMemorySource({ memoryDir });

  function rebuild() {
    // 相同文本只保留最新一次（附带最近使用的 cwd 与时间）
    const byText = new Map();
    for (const f of files.values()) {
      for (const ent of f.entries) {
        const prev = byText.get(ent.text);
        if (!prev || ent.ts > prev.ts) byText.set(ent.text, ent);
      }
    }
    entries = [...byText.values()]
      .sort((a, b) => b.ts - a.ts || a.text.length - b.text.length)
      .slice(0, maxEntries);
  }

  async function scan() {
    const dirs = await readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
    const nextFiles = new Map();
    let changed = !ready;

    await Promise.all(
      dirs
        .filter((d) => d.isDirectory())
        .map(async (d) => {
          const dir = join(sessionsRoot, d.name);
          const names = await readdir(dir).catch(() => []);
          for (const name of names) {
            if (!name.endsWith(".jsonl")) continue;
            const file = join(dir, name);
            let st;
            try {
              st = await stat(file);
            } catch {
              continue;
            }
            if (!st.isFile()) continue;
            const prev = files.get(file);
            if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
              nextFiles.set(file, prev);
              continue;
            }
            let raw = "";
            try {
              raw = await readFile(file, "utf8");
            } catch {
              if (prev) nextFiles.set(file, prev);
              continue;
            }
            nextFiles.set(file, {
              mtimeMs: st.mtimeMs,
              size: st.size,
              entries: extractPromptEntries(raw, { fallbackTs: st.mtimeMs }),
            });
            changed = true;
          }
        }),
    );
    if (nextFiles.size !== files.size) changed = true;
    files = nextFiles;
    if (changed) rebuild();
    ready = true;
  }

  async function refresh() {
    // 并发请求复用同一次扫描，避免互相覆盖缓存
    if (scanning) {
      await scanning;
      return;
    }
    scanning = Promise.all([scan(), memory.refresh()])
      .then(() => undefined)
      .finally(() => {
        scanning = null;
      });
    await scanning;
  }

  function combinedEntries() {
    const memoryEntries = memory.entries();
    if (memoryEntries.length === 0) return entries;
    // 历史里出现过的句子不再重复给出记忆候选
    const seen = new Set(entries.map((e) => e.text));
    return [...entries, ...memoryEntries.filter((e) => !seen.has(e.text))];
  }

  return {
    async list() {
      await refresh();
      return combinedEntries();
    },
    /** 当前是否检测到可用的 pi-memory 数据目录 */
    memoryAvailable() {
      return memory.isAvailable();
    },
    /** 仅用于测试：直接读取当前内存条目（不刷新） */
    peek() {
      return combinedEntries();
    },
  };
}
