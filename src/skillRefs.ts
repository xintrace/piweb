// `/skill:name` 展开后的 <skill> 块解析与展示还原工具

export interface SkillBlockItem {
  name: string;
  location: string;
  content: string;
  userMessage: string;
}

// 与 pi 的 parseSkillBlock 一致的单块格式；展示时允许一条消息里出现多个块（少见，兜底）
const SKILL_BLOCK_RE = /<skill name="([^"]+)" location="([^"]*)">\n([\s\S]*?)\n<\/skill>/g;

function matchToItem(m: RegExpMatchArray): SkillBlockItem {
  return {
    name: m[1] ?? "",
    location: m[2] ?? "",
    content: m[3] ?? "",
    userMessage: "",
  };
}

/** 整条消息就是一个 <skill> 块（后面可跟一段用户请求）时返回它 */
export function parseSkillBlock(text: string): SkillBlockItem | null {
  const t = String(text ?? "").trim();
  const exact = /^<skill name="([^"]+)" location="([^"]*)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/.exec(t);
  if (!exact) return null;
  return {
    name: exact[1] ?? "",
    location: exact[2] ?? "",
    content: exact[3] ?? "",
    userMessage: (exact[4] ?? "").trim(),
  };
}

/** 拆出消息里的全部 <skill> 块，剩余正文去掉多余空行 */
export function splitSkillBlocks(text: string): { skills: SkillBlockItem[]; rest: string } {
  const skills: SkillBlockItem[] = [];
  const raw = String(text ?? "");
  if (!raw.includes("<skill name=")) return { skills, rest: raw };
  const rest = raw.replace(SKILL_BLOCK_RE, "").replace(/\n{3,}/g, "\n\n").trim();
  for (const m of raw.matchAll(SKILL_BLOCK_RE)) {
    if (m[1]) skills.push(matchToItem(m));
  }
  return { skills, rest };
}

/** 编辑重发 / 复制 / 预览时把展开后的 <skill> 块还原为 `/skill:name` 命令 */
export function replaceSkillBlockWithCommand(text: string): string {
  const single = parseSkillBlock(text);
  if (single) {
    return single.userMessage ? `/skill:${single.name} ${single.userMessage}` : `/skill:${single.name}`;
  }
  const { skills, rest } = splitSkillBlocks(text);
  if (skills.length === 0) return text;
  return [...skills.map((s) => `/skill:${s.name}`), rest].filter(Boolean).join("\n\n");
}

export interface LeadingCommandSegment {
  text: string;
  /** 命中 `/skill:name` 命令词时填充名称 */
  skillName?: string;
}

/**
 * 输入框高亮分段：只有「开头就是 /skill:name + 空白 + 后续内容」时，
 * 才把第一段命令词拆出来作为高亮段，其余保持普通文本。
 * 正在输入 `/ski`、`/skill:`、`/skill:na`（后面还没空格）时不高亮，避免打字过程中样式跳动。
 */
export function splitLeadingSkillCommand(text: string): LeadingCommandSegment[] {
  const s = String(text ?? "");
  const m = /^\/skill:([^\s/]+)(\s)/.exec(s);
  if (!m) return [{ text: s }];
  const head = `/skill:${m[1]}`;
  const rest = s.slice(head.length);
  return [{ text: head, skillName: m[1] }, { text: rest }];
}

/**
 * 用户消息去重 key：pi 会把 `/skill:name args` 展开成 `<skill>` 块落盘，
 * 这里把「乐观消息里的命令写法」和「持久化里的展开块写法」归一成同一 key。
 */
export function userMessageMatchKey(text: string): string {
  const single = parseSkillBlock(text);
  if (single) return `skill:${single.name}\n${single.userMessage}`;
  const cmd = /^\/skill:([^\s]+)(?:\s+([\s\S]*))?$/.exec(String(text ?? "").trim());
  if (cmd) return `skill:${cmd[1]}\n${(cmd[2] ?? "").trim()}`;
  return String(text ?? "");
}
