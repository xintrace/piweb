// piweb 扩展问卷协议（纯 JS，供注入 pi 的内部扩展与测试共用）：
// 在 ui.select 的 title 首行放一个紧凑标记，前端识别后渲染「上一题 / 进度跳转 / 多选勾选」，
// 用户点击导航或多选确认时把约定的控制 token 作为 value 回传给扩展。

export const MARKER_PREFIX = "pwq:";
const CONTROL_PREFIX = "__piweb_qc__:";

/**
 * 解析带问卷标记的 select 标题。
 * 返回 { meta, cleanTitle }；非 piweb 问卷返回 meta: null 和原标题。
 */
export function parseQuestionnaireTitle(title) {
  const raw = String(title ?? "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length && i < 3; i++) {
    const line = lines[i].trim();
    if (!line.startsWith(MARKER_PREFIX)) continue;
    try {
      const data = JSON.parse(line.slice(MARKER_PREFIX.length));
      if (data && Number.isInteger(data.q) && Number.isInteger(data.total) && data.total > 0) {
        lines.splice(i, 1);
        const meta = {
          q: data.q,
          total: data.total,
          multi: Boolean(data.m),
          sel: Array.isArray(data.s) ? data.s.filter((n) => Number.isInteger(n) && n >= 0) : [],
          text: typeof data.t === "string" ? data.t : "",
          picked: Number.isInteger(data.p) && data.p >= 0 ? data.p : -1,
          maxReach: Number.isInteger(data.r) && data.r >= data.q ? data.r : data.q,
        };
        return { meta, cleanTitle: lines.join("\n").trim() };
      }
    } catch {
      return { meta: null, cleanTitle: raw };
    }
  }
  return { meta: null, cleanTitle: raw };
}

export function buildQuestionnaireTitle(meta, cleanTitle) {
  const compact = { q: meta.q, total: meta.total, m: meta.multi ? 1 : 0 };
  if (meta.sel?.length) compact.s = meta.sel;
  if (meta.text) compact.t = meta.text;
  if (Number.isInteger(meta.picked) && meta.picked >= 0) compact.p = meta.picked;
  if (Number.isInteger(meta.maxReach) && meta.maxReach > meta.q) compact.r = meta.maxReach;
  return `${MARKER_PREFIX}${JSON.stringify(compact)}\n${cleanTitle}`;
}

export function prevToken() {
  return `${CONTROL_PREFIX}prev`;
}

export function gotoToken(index) {
  return `${CONTROL_PREFIX}goto:${index}`;
}

export function multiToken(sel, text = "") {
  return `${CONTROL_PREFIX}multi:${JSON.stringify({ sel, text })}`;
}

export function customToken(text) {
  return `${CONTROL_PREFIX}custom:${JSON.stringify(String(text ?? ""))}`;
}

/** 判断 select/input 回传的 value 是否是导航/多选控制 token，是则解析为结构化指令 */
export function parseControlToken(value) {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s.startsWith(CONTROL_PREFIX)) return null;
  const body = s.slice(CONTROL_PREFIX.length);
  if (body === "prev") return { type: "prev" };
  if (body.startsWith("goto:")) {
    const index = Number.parseInt(body.slice(5), 10);
    return Number.isInteger(index) ? { type: "goto", index } : null;
  }
  if (body.startsWith("custom:")) {
    try {
      const text = JSON.parse(body.slice(7));
      return typeof text === "string" ? { type: "custom", text } : null;
    } catch {
      return null;
    }
  }
  if (body.startsWith("multi:")) {
    try {
      const data = JSON.parse(body.slice(6));
      const sel = Array.isArray(data?.sel)
        ? [...new Set(data.sel.filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b)
        : [];
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      return { type: "multi", sel, text };
    } catch {
      return null;
    }
  }
  return null;
}
