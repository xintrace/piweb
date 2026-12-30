/**
 * 解析扩展 `ui.select` 请求的展示内容。
 *
 * 扩展（如 rpiv-ask-user-question 的 RPC 回退路径）会把题干和选项预览拼进
 * title，选项文本则是 `N. label — description` 形式的字符串。这里把它们拆成
 * 结构化数据，供卡片组件分段渲染，避免长文本挤成一团。
 */

export interface UiSelectOption {
  /** 原始选项字符串，回传给扩展时必须原样返回 */
  raw: string;
  /** 展示用序号（1 起始） */
  index: number;
  label: string;
  description: string;
  recommended: boolean;
  /** 是否是插件自动追加的「自定义输入」哨兵选项（Type something. / 输入内容） */
  freeText: boolean;
  preview?: string;
}

export interface UiQuestionnaireProgress {
  /** 0 起始的当前题号 */
  q: number;
  total: number;
  /** 当前题是否多选 */
  multi: boolean;
  /** 多选已勾选的选项下标（0 起始，用于回改预填） */
  sel: number[];
  /** 已输入的自定义文本（用于回改预填） */
  text: string;
  /** 单选已选中的选项下标（0 起始，-1 表示未选/自定义） */
  picked: number;
  /** 进度条允许回跳的最大题号（0 起始，含下一道未答题） */
  maxReach: number;
}

export interface UiSelectView {
  /** 题干前缀，如 `[填写草稿]` 中的 `填写草稿` */
  header: string;
  question: string;
  options: UiSelectOption[];
  /** piweb 问卷包装器注入的进度与导航元数据；普通扩展 select 为 null */
  progress: UiQuestionnaireProgress | null;
}

const PWQ_MARKER = /^pwq:(\{.*\})$/;
const CONTROL_PREFIX = "__piweb_qc__:";

export function uiPrevToken(): string {
  return `${CONTROL_PREFIX}prev`;
}

export function uiGotoToken(index: number): string {
  return `${CONTROL_PREFIX}goto:${index}`;
}

export function uiMultiToken(sel: number[], text = ""): string {
  return `${CONTROL_PREFIX}multi:${JSON.stringify({ sel, text })}`;
}

function stripQuestionnaireMarker(title: string): { progress: UiQuestionnaireProgress | null; body: string } {
  const normalized = title.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  for (let i = 0; i < lines.length && i < 3; i++) {
    const m = PWQ_MARKER.exec(lines[i].trim());
    if (!m) continue;
    try {
      const d = JSON.parse(m[1]) as Record<string, unknown>;
      if (typeof d.q === "number" && typeof d.total === "number" && d.total > 0) {
        lines.splice(i, 1);
        return {
          progress: {
            q: d.q,
            total: d.total,
            multi: Boolean(d.m),
            sel: Array.isArray(d.s) ? (d.s.filter((n) => typeof n === "number" && n >= 0) as number[]) : [],
            text: typeof d.t === "string" ? d.t : "",
            picked: typeof d.p === "number" && d.p >= 0 ? d.p : -1,
            maxReach: typeof d.r === "number" && d.r >= d.q ? d.r : d.q,
          },
          body: lines.join("\n"),
        };
      }
    } catch {
      return { progress: null, body: normalized };
    }
  }
  return { progress: null, body: normalized };
}

const PREVIEW_HEADER = /^---\s*(\d+)\.\s*(.*?)\s+preview\s*---\s*$/;
const RECOMMENDED_SUFFIX = /\s*[（(]\s*(?:Recommended|推荐)\s*[)）]\s*$/i;
const FREE_TEXT_LABEL = /^(?:type something|type your own answer|输入内容|输入其他内容|其他内容)[.。]?$/i;

export function parseUiSelectRequest(title: string, rawOptions: string[]): UiSelectView {
  const stripped = stripQuestionnaireMarker(title);
  const lines = stripped.body.split("\n");
  const promptLines: string[] = [];
  const previews = new Map<number, string>();
  let previewIndex: number | null = null;
  let previewLines: string[] = [];

  const flushPreview = () => {
    if (previewIndex !== null) {
      previews.set(previewIndex, previewLines.join("\n").trim());
    }
    previewIndex = null;
    previewLines = [];
  };

  for (const line of lines) {
    const match = PREVIEW_HEADER.exec(line.trim());
    if (match) {
      flushPreview();
      previewIndex = Number.parseInt(match[1], 10);
      continue;
    }
    if (previewIndex !== null) previewLines.push(line);
    else promptLines.push(line);
  }
  flushPreview();

  let question = promptLines.join("\n").trim();
  let header = "";
  const headerMatch = /^\[([^\]\n]+)\]\s*([\s\S]*)$/.exec(question);
  if (headerMatch) {
    header = headerMatch[1].trim();
    question = headerMatch[2].trim();
  }

  const options = rawOptions.map((raw, i) => {
    const option = parseUiSelectOption(raw, i + 1);
    const preview = previews.get(option.index);
    return preview ? { ...option, preview } : option;
  });

  return { header, question, options, progress: stripped.progress };
}

function parseUiSelectOption(raw: string, fallbackIndex: number): UiSelectOption {
  let text = raw.trim();
  let index = fallbackIndex;
  const numbered = /^(\d+)\.\s+([\s\S]+)$/.exec(text);
  if (numbered) {
    index = Number.parseInt(numbered[1], 10);
    text = numbered[2].trim();
  }

  let label = text;
  let description = "";
  const dash = text.indexOf(" — ");
  if (dash >= 0) {
    label = text.slice(0, dash).trim();
    description = text.slice(dash + 3).trim();
  }

  const recommended = RECOMMENDED_SUFFIX.test(label);
  if (recommended) label = label.replace(RECOMMENDED_SUFFIX, "").trim();
  const freeText = FREE_TEXT_LABEL.test(label);

  return { raw, index, label: label || text, description, recommended, freeText };
}
