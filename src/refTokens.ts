// 输入框引用高亮分段：/skill 命令、@文件引用、[title](#session:id) 会话引用
export type RefTokenKind = "skill" | "file" | "session";

export interface RefTokenSegment {
  text: string;
  kind?: RefTokenKind;
  skillName?: string;
}

const SKILL_HEAD_RE = /^\/skill:([^\s/]+)(?=\s)/;
const SESSION_REF_RE = /\[[^\]\r\n]+\]\(#session:[^)\s]+\)/g;
// 遇到中文标点截断路径，避免把后面的正文一并吞进引用
const AT_REF_RE = /(^|\s)(@[^\s@，。；：！？、]+)/g;

/** 把输入框文本切成普通文本与引用 token，供 backdrop 高亮渲染 */
export function splitRefTokens(text: string): RefTokenSegment[] {
  const src = String(text ?? "");
  if (!src) return [];
  const tokens: { start: number; end: number; kind: RefTokenKind; skillName?: string }[] = [];

  // `/skill:name` 仅在开头且后面跟空白时高亮（避免输入过程中样式跳动）
  const skill = SKILL_HEAD_RE.exec(src);
  if (skill) {
    tokens.push({ start: 0, end: skill[0].length, kind: "skill", skillName: skill[1] });
  }

  for (const m of src.matchAll(SESSION_REF_RE)) {
    if (m.index === undefined) continue;
    tokens.push({ start: m.index, end: m.index + m[0].length, kind: "session" });
  }

  // @文件引用：前面是行首或空白，规则与 api.ts 的 AT_REF_RE 保持一致
  for (const m of src.matchAll(AT_REF_RE)) {
    const lead = m[1] ?? "";
    const raw = m[2] ?? "";
    const path = raw.slice(1).replace(/[.,;:!?，。；：！？]+$/, "");
    if (!path || path.startsWith("/") || path.split("/").includes("..")) continue;
    const start = (m.index ?? 0) + lead.length;
    tokens.push({ start, end: start + 1 + path.length, kind: "file" });
  }

  if (tokens.length === 0) return [{ text: src }];
  tokens.sort((a, b) => a.start - b.start);

  const segments: RefTokenSegment[] = [];
  let cursor = 0;
  for (const t of tokens) {
    if (t.start < cursor) continue;
    if (t.start > cursor) segments.push({ text: src.slice(cursor, t.start) });
    segments.push({
      text: src.slice(t.start, t.end),
      kind: t.kind,
      ...(t.skillName ? { skillName: t.skillName } : {}),
    });
    cursor = t.end;
  }
  if (cursor < src.length) segments.push({ text: src.slice(cursor) });
  return segments;
}
