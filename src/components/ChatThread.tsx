import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { Message, ToolPart } from "../types";
import { useStreamTurn } from "../streamStore";
import { copyToClipboard } from "../clipboard";
import { Markdown } from "../markdown";
import { fetchNetSpeed, setSessionLabel } from "../api";
import {
  AlertIcon,
  ArrowDownIcon,
  BookmarkIcon,
  BulbIcon,
  ChatIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  DiffIcon,
  FileIcon,
  FolderIcon,
  GitBranchIcon,
  LockIcon,
  LockOpenIcon,
  PencilIcon,
  SearchIcon,
  TerminalIcon,
  MoreIcon,
  WrenchIcon,
} from "./Icons";
import { FileTypeIcon } from "./FileTypeIcon";
import { SelectionQuoteButton, useDomSelectionQuote } from "./SelectionQuote";
import { useRevealInFinderMenu } from "./RevealInFinderMenu";
import { useLang, useT } from "../i18n";
import { buildOutline, formatOutlineTime, splitOutlineRail } from "../outline";
import { loadRailLocked, saveRailLocked } from "../stationPrefs";
import { replaceSessionRefsWithTokens, splitSessionRefs } from "../sessionRefs";
import { replaceSkillBlockWithCommand, splitSkillBlocks } from "../skillRefs";
import { buildRoundProcess, isRoundProcessCollapsed, loadRoundFold, saveRoundFold, type RoundProcessSummary } from "../roundProcess";
import { collectRoundStats, type RoundStats as RoundStatsData } from "../roundStats";
import { earlierWindowStart } from "../messageWindow";
import { isCoarsePointer } from "../appHelpers";

const FILE_REF_RE = /<file name="([^"]*)">\n?([\s\S]*?)\n?<\/file>\s*/g;
const INITIAL_WINDOW = 80;
const WINDOW_CHUNK = 80;

/** 拆分用户消息中由 @path 引用展开的 <file> 块，用于折叠展示文件内容 */
function splitFileRefs(text: string): { refs: { name: string; content: string }[]; rest: string } {
  const refs: { name: string; content: string }[] = [];
  const rest = text
    .replace(FILE_REF_RE, (_m, name: string, content: string) => {
      refs.push({ name, content });
      return "";
    })
    .trim();
  return { refs, rest };
}

/** 用户消息分段：连续以 ">" 开头的行作为引用块，其余保持纯文本 */
type UserSegment = { quote: string } | { text: string };

function splitQuoteSegments(text: string): UserSegment[] {
  const segments: UserSegment[] = [];
  let buffer: string[] = [];
  let quoting = false;
  const flush = () => {
    if (buffer.length === 0) return;
    const joined = buffer.join("\n");
    if (quoting) {
      const quote = joined.replace(/^>\s?/gm, "").trim();
      if (quote) segments.push({ quote });
    } else {
      const plain = joined.trim();
      if (plain) segments.push({ text: plain });
    }
    buffer = [];
  };
  for (const line of text.split("\n")) {
    const isQuote = line.startsWith(">");
    if (buffer.length > 0 && isQuote !== quoting) flush();
    quoting = isQuote;
    buffer.push(line);
  }
  flush();
  return segments;
}

/** 用户消息超过该高度（px）时自动折叠，避免长文本刷屏 */
const USER_MSG_FOLD_HEIGHT = 240;

const UserMessage = memo(function UserMessage({
  text,
  images,
  entryId,
  pending,
  onFork,
  copyText,
  copied = false,
  onCopy,
}: {
  text: string;
  images?: string[];
  entryId?: string;
  pending?: "sending" | "sent";
  onFork?: (entryId: string) => void;
  copyText?: string;
  copied?: boolean;
  onCopy?: () => void;
}) {
  const tr = useT();
  // `/skill:name` 展开后的 <skill> 块折叠为引用卡片（与 # 会话引用、@ 文件引用一致），正文只留用户请求
  const { skills: skillRefs, rest: afterSkillRefs } = useMemo(() => splitSkillBlocks(text), [text]);
  const { refs: sessionRefs, rest: afterSessionRefs } = useMemo(() => splitSessionRefs(afterSkillRefs), [afterSkillRefs]);
  const { refs, rest } = useMemo(() => splitFileRefs(afterSessionRefs), [afterSessionRefs]);
  // 图片已渲染为缩略图，气泡里不再显示 [图片×n] 标记
  const restDisplay = rest.replace(/\[图片×\d+\]/g, "").trim();
  // 引用到输入框时写入的 ">" 前缀在气泡里渲染为引用块，而不是原样显示符号
  const segments = useMemo(() => splitQuoteSegments(restDisplay), [restDisplay]);
  const [expanded, setExpanded] = useState(false);
  const [foldable, setFoldable] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // 消息内容变化时恢复默认折叠
  useEffect(() => {
    setExpanded(false);
  }, [text]);

  // 测量内容高度，超过阈值时自动折叠长消息
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    let alive = true;
    const measure = () => {
      if (alive) setFoldable(el.scrollHeight > USER_MSG_FOLD_HEIGHT + 1);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (typeof document !== "undefined" && document.fonts) {
      document.fonts.ready.then(measure).catch(() => {});
    }
    return () => {
      alive = false;
      ro?.disconnect();
    };
  }, [text]);

  const collapsed = foldable && !expanded;
  return (
    <div className={`user-row ${pending === "sending" ? "sending" : ""}`}>
      <div className="user-msg">
        <div ref={contentRef} className={`user-msg-content ${collapsed ? "is-collapsed" : ""}`}>
        {skillRefs.length > 0 && (
          <div className="skill-pills">
            {skillRefs.map((s, i) => (
              <details key={`${s.name}-${i}`} className="skill-pill">
                <summary title={tr("点击展开/收起技能指令")}>
                  <span className="skill-pill-name">/skill:{s.name}</span>
                </summary>
                <pre className="skill-pill-detail">{s.content}</pre>
              </details>
            ))}
          </div>
        )}
        {sessionRefs.length > 0 && (
          <div className="ref-pills">
            {sessionRefs.map((r, i) => (
              <details key={`${r.id}-${i}`} className="ref-pill is-session">
                <summary title={tr("点击展开/收起引用的会话历史")}>
                  <span className="ref-pill-name">#{r.title}</span>
                </summary>
                <pre className="ref-pill-detail">{r.body}</pre>
              </details>
            ))}
          </div>
        )}
        {refs.length > 0 && (
          <div className="ref-pills">
            {refs.map((r, i) => (
              <details key={`${r.name}-${i}`} className="ref-pill is-file">
                <summary title={tr("点击展开/收起引用的文件内容")}>
                  <span className="ref-pill-name">@{r.name}</span>
                </summary>
                <pre className="ref-pill-detail">{r.content}</pre>
              </details>
            ))}
          </div>
        )}
        {images && images.length > 0 && (
          <div className="user-images">
            {images.map((src, i) => (
              <img key={`${src}-${i}`} src={src} alt={tr("图片 {n}", { n: i + 1 })} loading="lazy" />
            ))}
          </div>
        )}
        {segments.map((seg, i) =>
          "quote" in seg ? (
            <blockquote key={i} className="user-quote">
              {seg.quote}
            </blockquote>
          ) : (
            <div key={i} className="user-text">
              {seg.text}
            </div>
          ),
        )}
        </div>
        {foldable && (
          <button
            type="button"
            className="msg-fold-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <ChevronDownIcon size={12} />{expanded ? tr("收起") : tr("展开全部（{n} 字）", { n: restDisplay.length })}
          </button>
        )}
        {pending === "sending" && (
          <span className="msg-state" role="status" aria-label={tr("发送中")}>
            <span className="spinner" />
          </span>
        )}
      </div>
      {(copyText || (entryId && onFork && !pending)) && (
        <div className="user-actions">
          {copyText && onCopy && (
            <button
              type="button"
              className="user-action-btn"
              title={tr("复制消息")}
              aria-label={tr("复制消息")}
              onClick={onCopy}
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              {copied ? tr("已复制") : tr("复制")}
            </button>
          )}
          {entryId && onFork && !pending && (
            <button
              type="button"
              className="user-action-btn"
              title={tr("从此消息分叉到新会话，原文放回输入框可修改重发")}
              onClick={() => onFork(entryId)}
            >
              <PencilIcon size={12} />
              {tr("编辑重发")}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

function toolBodyText(tool: ToolPart, tr: (s: string) => string): string {
  if (tool.body) return tr(tool.body);
  if (tool.status === "run") return tr("运行中…");
  return "";
}

function toolKindIcon(name: string) {
  switch (name) {
    case "read":
      return FileIcon;
    case "bash":
    case "powershell":
      return TerminalIcon;
    case "edit":
    case "write":
      return PencilIcon;
    case "grep":
    case "find":
      return SearchIcon;
    case "ls":
      return FolderIcon;
    default:
      return WrenchIcon;
  }
}

interface DiffRow {
  t: "ctx" | "add" | "del";
  l: string;
}

/** 行级 diff：去掉公共前后缀后，中间整段标为删除/新增，足够清晰地展示 edit 的局部替换 */
function diffRows(oldText: string, newText: string): DiffRow[] {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA -= 1;
    endB -= 1;
  }
  const rows: DiffRow[] = [];
  for (let i = 0; i < start; i += 1) rows.push({ t: "ctx", l: a[i]! });
  for (let i = start; i <= endA; i += 1) rows.push({ t: "del", l: a[i]! });
  for (let i = start; i <= endB; i += 1) rows.push({ t: "add", l: b[i]! });
  for (let i = endA + 1; i < a.length; i += 1) rows.push({ t: "ctx", l: a[i]! });
  return rows;
}

const DIFF_MAX_ROWS = 400;

function DiffLines({ rows }: { rows: DiffRow[] }) {
  const tr = useT();
  const shown = rows.slice(0, DIFF_MAX_ROWS);
  return (
    <>
      {shown.map((r, i) => {
        let sign = " ";
        if (r.t === "add") sign = "+";
        else if (r.t === "del") sign = "-";
        return (
          <div key={i} className={`diff-line ${r.t}`}>
            <span className="diff-sign">{sign}</span>
            <span className="diff-text">{r.l || " "}</span>
          </div>
        );
      })}
      {rows.length > DIFF_MAX_ROWS && (
        <div className="diff-more">{tr("还有 {n} 行未显示", { n: rows.length - DIFF_MAX_ROWS })}</div>
      )}
    </>
  );
}

function EditDiff({ edit }: { edit: NonNullable<ToolPart["edit"]> }) {
  return (
    <div className="edit-diff">
      {edit.edits.map((e, i) => (
        <div key={i} className="diff-hunk">
          <DiffLines rows={diffRows(e.oldText, e.newText)} />
        </div>
      ))}
    </div>
  );
}

const WRITE_PREVIEW_LINES = 120;

function WritePreview({ write }: { write: NonNullable<ToolPart["write"]> }) {
  const tr = useT();
  const lines = write.content.split("\n");
  const rows: DiffRow[] = lines.slice(0, WRITE_PREVIEW_LINES).map((l) => ({ t: "add", l }));
  return (
    <div className="edit-diff write-preview">
      <DiffLines rows={rows} />
      {lines.length > WRITE_PREVIEW_LINES && (
        <div className="diff-more">{tr("还有 {n} 行未显示", { n: lines.length - WRITE_PREVIEW_LINES })}</div>
      )}
    </div>
  );
}

/** 工具头部的变更摘要（edit：+新增 −删除；write：+N 行） */
function toolSummary(tool: ToolPart): string | null {
  if (tool.edit) {
    let add = 0;
    let del = 0;
    for (const e of tool.edit.edits) {
      for (const r of diffRows(e.oldText, e.newText)) {
        if (r.t === "add") add += 1;
        else if (r.t === "del") del += 1;
      }
    }
    return `+${add} −${del}`;
  }
  if (tool.write) return `+${tool.write.content.split("\n").length}`;
  return null;
}

const ToolRow = memo(function ToolRow({ tool, autoCollapse = false }: { tool: ToolPart; autoCollapse?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(Boolean(tool.open) && !autoCollapse);
  // 工具身份变了（切会话/重新加载出不同命令）时跟随默认展开状态；同一工具的内容更新保持用户当前的展开状态
  const identity = `${tool.name}\u0000${tool.arg}`;
  useEffect(() => {
    setOpen(Boolean(tool.open) && !autoCollapse);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);
  useEffect(() => {
    if (tool.open) setOpen(!autoCollapse);
  }, [tool.open, autoCollapse]);
  // 实时工具在出现回复文本时会被置为折叠（bash 运行中自动展开，但助手开始回复后收起）
  useEffect(() => {
    if (!tool.open && tool.status === "run") setOpen(false);
  }, [tool.open, tool.status]);
  // 开启「自动折叠」时无论运行中还是已结束的对话都收起，关闭后恢复默认展开行为
  useEffect(() => {
    if (autoCollapse) setOpen(false);
  }, [autoCollapse]);

  const summary = toolSummary(tool);
  const hasBody = Boolean(tool.edit || tool.write || tool.body || (tool.images && tool.images.length > 0));
  const bodyRef = useRef<HTMLDivElement>(null);
  // 运行中工具的输出实时增长时自动滚到底部（bash 等长输出）
  useEffect(() => {
    if (!open || tool.status !== "run") return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, tool.body, tool.status]);
  return (
    <div className={`tool ${open ? "open" : ""}`}>
      <button
        type="button"
        className="tool-head"
        aria-expanded={open}
        title={tool.arg ? `${tool.name} ${tool.arg}` : tool.name}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="arrow"><ChevronRightIcon size={12} /></span>
        {(() => {
          const ToolIcon = toolKindIcon(tool.name);
          return <ToolIcon size={14} className="tool-icon" />;
        })()}
        <span className="name">{tool.name}</span>
        <span className="arg">{tool.arg}</span>
        {summary && <span className="tool-summary">{summary}</span>}
        <span className={`st ${tool.status}`}>
          {tool.status === "run" && <span className="spinner" />}
          {tool.status === "ok" && <CheckIcon size={12} />}
          {tool.status === "err" && <AlertIcon size={12} />}
          <span className="st-text">{tr(tool.statusText).replace(/^[✓✕]\s*/, "")}</span>
        </span>
      </button>
      {open && (hasBody || tool.status === "run") && (
        <div className="tool-body" ref={bodyRef}>
          {tool.edit && <EditDiff edit={tool.edit} />}
          {!tool.edit && tool.write && <WritePreview write={tool.write} />}
          {!tool.edit && !tool.write && (
            <>
              {toolBodyText(tool, tr)}
              {tool.images && tool.images.length > 0 && (
                <div className="tool-images">
                  {tool.images.map((src, i) => (
                    <a key={`${src}-${i}`} href={src} target="_blank" rel="noreferrer noopener">
                      <img src={src} alt={tr("工具图片 {n}", { n: i + 1 })} loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});

/** pi 的 assistant thinking 块：思考流式输出中默认展开，思考结束后自动收起，也允许手动切换 */
const ThinkingBlock = memo(function ThinkingBlock({ text, streaming = false, autoCollapse = false }: { text: string; streaming?: boolean; autoCollapse?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(streaming);
  useEffect(() => {
    // 正在流式输出的最新思考始终展开，思考结束（或自动折叠设置变化）后才折叠
    setOpen(streaming);
  }, [streaming, autoCollapse]);
  return (
    <div className={`thinking ${open ? "open" : ""}`}>
      <button
        type="button"
        className="thinking-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="arrow"><ChevronRightIcon size={12} /></span>
        <BulbIcon size={12} />
        <span>{tr("思考过程")}</span>
        <span className="thinking-len">{tr("{n} 字", { n: text.length })}</span>
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  );
});

/** 轮次级过程组头：把一轮里多个思考过程与工具调用合并为一个折叠组 */
const ProcessGroupHead = memo(function ProcessGroupHead({
  summary,
  collapsed,
  onToggle,
}: {
  summary: RoundProcessSummary;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const tr = useT();
  const stats =
    summary.thinking > 0 && summary.tools > 0
      ? tr("思考 {t} · 工具 {m}", { t: summary.thinking, m: summary.tools })
      : summary.thinking > 0
        ? tr("{n} 次思考", { n: summary.thinking })
        : tr("{n} 次工具", { n: summary.tools });
  return (
    <div className={`process-group ${collapsed ? "" : "open"}`}>
      <button
        type="button"
        className="process-group-head"
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <span className="arrow"><ChevronRightIcon size={12} /></span>
        <BulbIcon size={12} />
        <span>{tr("思考与工具")}</span>
        <span className="process-group-stats">{stats}</span>
      </button>
    </div>
  );
});

/** 压缩点 / 分支摘要等分隔事件 */
function EntryDivider({ label, detail, tone }: { label: string; detail?: string; tone?: "info" | "warn" }) {
  const tr = useT();
  const translateDivider = (text: string) => {
    const m = /^上下文已压缩（(\d+)k tokens）$/.exec(text);
    if (m) return tr("上下文已压缩（{kb}k tokens）", { kb: m[1] });
    return tr(text);
  };
  return (
    <div className={`entry-divider ${tone === "warn" ? "warn" : ""}`}>
      <span className="entry-divider-line" />
      <span className="entry-divider-label">{translateDivider(label)}</span>
      {detail && (
        <details className="entry-divider-detail">
          <summary>{tr("查看摘要")}</summary>
          <Markdown text={detail} />
        </details>
      )}
      <span className="entry-divider-line" />
    </div>
  );
}

export type RunStatusKind = "running" | "bash" | "compacting";

/** 消息流末尾的运行状态行：贴近正在输出的内容，代替原来右上角的悬浮状态 */
function RunStatusLine({ kind }: { kind: RunStatusKind }) {
  const tr = useT();

  let label = tr("运行中…");
  if (kind === "bash") label = tr("执行命令中…");
  else if (kind === "compacting") label = tr("正在压缩上下文…");

  return (
    <div className="run-status" role="status" aria-live="polite">
      <span className="spinner" />
      <span>{label}</span>
    </div>
  );
}

export interface BranchView {
  leafId: string;
  name: string;
  active: boolean;
}

type RoundFileOp = { kind: "edit"; oldText: string; newText: string } | { kind: "write"; content: string };

interface RoundFileChange {
  path: string;
  added: number;
  removed: number;
  ops: RoundFileOp[];
}

interface RoundMeta {
  branchEntryId?: string;
  labelEntryId?: string;
  suggestedLabel?: string;
  files: RoundFileChange[];
  stats: RoundStatsData;
}

function normalizeRoundPath(raw: string, cwd: string | null): string {
  let p = raw.trim();
  let root = "";
  if (cwd) root = cwd.endsWith("/") ? cwd : `${cwd}/`;
  if (root && p.startsWith(root)) p = p.slice(root.length);
  else if (p.startsWith("./")) p = p.slice(2);
  return p;
}

function countLineDiff(oldText: string, newText: string): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const r of diffRows(oldText, newText)) {
    if (r.t === "add") add += 1;
    else if (r.t === "del") del += 1;
  }
  return { add, del };
}

/** 汇总一轮对话中成功 edit/write 的文件、增删行数与具体操作序列（供轮末 diff 展开预览） */
function collectRoundFileChanges(round: Message[], cwd: string | null): RoundFileChange[] {
  const byPath = new Map<string, RoundFileChange>();
  const ensure = (raw: string): RoundFileChange | null => {
    const p = normalizeRoundPath(raw, cwd);
    if (!p) return null;
    let item = byPath.get(p);
    if (!item) {
      item = { path: p, added: 0, removed: 0, ops: [] };
      byPath.set(p, item);
    }
    return item;
  };
  for (const m of round) {
    if (m.kind !== "assistant") continue;
    for (const part of m.parts) {
      if (part.kind !== "tool" || part.status === "err") continue;
      if (part.edit?.path) {
        const item = ensure(part.edit.path);
        if (!item) continue;
        for (const e of part.edit.edits) {
          const { add, del } = countLineDiff(e.oldText, e.newText);
          item.added += add;
          item.removed += del;
          item.ops.push({ kind: "edit", oldText: e.oldText, newText: e.newText });
        }
      }
      if (part.write?.path) {
        const item = ensure(part.write.path);
        if (!item) continue;
        item.added += part.write.content.split("\n").length;
        item.ops.push({ kind: "write", content: part.write.content });
      }
    }
  }
  return [...byPath.values()];
}

function buildRoundMeta(messages: Message[], cwd: string | null): Map<number, RoundMeta> {
  const map = new Map<number, RoundMeta>();
  let start = 0;
  for (let i = 0; i <= messages.length; i += 1) {
    if (i !== messages.length && messages[i]?.kind !== "user") continue;
    if (i > start) {
      const round = messages.slice(start, i);
      // 只有用户消息、尚无助手回复的轮次（如首条消息刚发出、仍在生成）不生成轮末信息栏，
      // 避免会话一开始就出现「分支 / 标签」按钮
      if (!round.some((m) => m.kind === "assistant")) {
        start = i;
        continue;
      }
      const meta: RoundMeta = { files: collectRoundFileChanges(round, cwd), stats: collectRoundStats(round) };
      for (let k = round.length - 1; k >= 0; k -= 1) {
        const m = round[k];
        if (!m || !m.entryId || meta.branchEntryId) continue;
        meta.branchEntryId = m.entryId;
      }
      for (let k = round.length - 1; k >= 0; k -= 1) {
        const m = round[k];
        if (m && (m.kind === "user" || m.kind === "assistant") && m.entryId) {
          meta.labelEntryId = m.entryId;
          break;
        }
      }
      // 自动标签名：优先取该轮用户提问首行前 12 字，为空则取助手回复首行
      const firstUser = round.find((m) => m.kind === "user") as Extract<Message, { kind: "user" }> | undefined;
      let text = (firstUser?.text ?? "")
        .replace(/<file name="[^"]*">\n?[\s\S]*?\n?<\/file>\s*/g, "")
        .replace(/\[图片×\d+\]/g, "")
        .trim();
      if (!text) {
        for (let k = round.length - 1; k >= 0 && !text; k -= 1) {
          const m = round[k];
          if (m?.kind === "assistant") {
            for (const p of m.parts) {
              if (p.kind === "text" && p.text.trim()) { text = p.text.trim(); break; }
            }
          }
        }
      }
      const firstLine = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "标记";
      meta.suggestedLabel = firstLine.slice(0, 12);
      map.set(i - 1, meta);
    }
    start = i;
  }
  return map;
}

function fmtDuration(sec: number): string {
  if (sec < 60) return `${Number(sec.toFixed(1))}s`;
  const m = Math.floor(sec / 60);
  return `${m}m${Math.round(sec % 60)}s`;
}

/** 拆分目录与文件名：目录部分用于左侧省略，文件名始终完整显示 */
function splitEditedFilePath(path: string): { dir: string; name: string } {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (idx < 0) return { dir: "", name: path };
  return { dir: path.slice(0, idx + 1), name: path.slice(idx + 1) };
}

/** 会话 cwd 之外的绝对路径（如全局配置）用根目录作为基准定位 */
function revealCwdForPath(cwd: string | null | undefined, path: string): string | null {
  if (!cwd) return null;
  const root = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith("/") && !path.startsWith(root) ? "/" : cwd;
}

/** 本轮修改文件卡片：文件级 +N −M 汇总，支持单文件或整轮展开本轮 diff */
function EditedFilesSection({ files, onOpenFile, cwd }: { files: RoundFileChange[]; onOpenFile?: (path: string) => void; cwd?: string | null }) {
  const tr = useT();
  const { openRevealMenu, openRevealMenuAt, menuElement: revealMenu } = useRevealInFinderMenu();
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const totalAdd = files.reduce((acc, f) => acc + f.added, 0);
  const totalDel = files.reduce((acc, f) => acc + f.removed, 0);
  const allOpen = files.length > 0 && files.every((f) => openMap[f.path]);
  return (
    <section className="edited-files" aria-label={tr("编辑的文件")}>
      <div className="edited-files-head">
        <PencilIcon size={12} />
        <span>{tr("本轮编辑的文件")}</span>
        <span className="edited-files-count">{files.length}</span>
        <span className="edited-files-sum"><span className="add">+{totalAdd}</span> <span className="del">−{totalDel}</span></span>
        <button
          type="button"
          className="round-diff-toggle"
          onClick={() => {
            const next: Record<string, boolean> = {};
            for (const f of files) next[f.path] = !allOpen;
            setOpenMap(next);
          }}
        >
          <DiffIcon size={12} />
          <span>{allOpen ? tr("收起 diff") : tr("查看本轮 diff")}</span>
        </button>
      </div>
      <div className="edited-files-list">
        {files.map((f) => {
          const isOpen = Boolean(openMap[f.path]);
          const { dir, name } = splitEditedFilePath(f.path);
          return (
            <div key={f.path} className="edited-file-row">
              <div className="edited-file-item">
                <button
                  type="button"
                  className="edited-file-expand"
                  title={isOpen ? tr("收起本轮 diff") : tr("展开本轮 diff")}
                  aria-expanded={isOpen}
                  onClick={() => setOpenMap((prev) => ({ ...prev, [f.path]: !prev[f.path] }))}
                >
                  {isOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                </button>
                <button
                  type="button"
                  className="edited-file"
                  title={tr("点击查看 {path}（完整文件）", { path: f.path })}
                  onClick={() => onOpenFile?.(f.path)}
                  onContextMenu={(e) => openRevealMenu(e, revealCwdForPath(cwd, f.path), f.path)}
                >
                  <FileTypeIcon path={f.path} />
                  <span className="edited-file-path">
                    {dir && (
                      <>
                        <span className="edited-file-dir">{dir.slice(0, -1)}</span>
                        <span className="edited-file-sep">{dir.slice(-1)}</span>
                      </>
                    )}
                    <span className="edited-file-name">{name}</span>
                  </span>
                  <span className="edited-file-diff"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>
                </button>
                <button
                  type="button"
                  className="edited-file-more"
                  aria-label={tr("文件操作")}
                  title={tr("文件操作")}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openRevealMenuAt(Math.max(8, r.right - 176), r.bottom + 4, revealCwdForPath(cwd, f.path), f.path);
                  }}
                >
                  <MoreIcon size={13} />
                </button>
              </div>
              {isOpen && (
                <div className="round-file-diff">
                  {f.ops.map((op, i) =>
                    op.kind === "edit"
                      ? <EditDiff key={i} edit={{ path: f.path, edits: [{ oldText: op.oldText, newText: op.newText }] }} />
                      : <WritePreview key={i} write={{ path: f.path, content: op.content }} />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {revealMenu}
    </section>
  );
}

/** 模型错误原文可能是一大段 JSON（如 429 配额提示），提取其中的 message 字段便于阅读 */
function formatModelError(raw: string): string {
  const idx = raw.indexOf("{");
  const prefix = idx > 0 ? raw.slice(0, idx).trim() : "";
  if (idx >= 0) {
    try {
      const obj = JSON.parse(raw.slice(idx)) as { message?: unknown };
      if (typeof obj.message === "string" && obj.message.trim()) {
        return prefix ? `${prefix} ${obj.message.trim()}` : obj.message.trim();
      }
    } catch {
      // 非 JSON，原样展示
    }
  }
  return raw;
}

/** 字节/秒格式化：B/s、KB/s、MB/s、GB/s */
function formatByteRate(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0 B/s";
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

/** 运行中显示本机网络上传/下载速度（每秒轮询服务端网卡计数） */
function NetSpeedStat() {
  const tr = useT();
  const [speed, setSpeed] = useState<{ up: number; down: number } | null>(null);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      const next = await fetchNetSpeed();
      if (!alive) return;
      if (next) setSpeed(next);
      timer = window.setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);
  if (!speed) return null;
  return (
    <span
      className="round-stat net-speed"
      title={`${tr("上传速度")} ${formatByteRate(speed.up)}\n${tr("下载速度")} ${formatByteRate(speed.down)}`}
    >
      ↑ {formatByteRate(speed.up)} ↓ {formatByteRate(speed.down)}
    </span>
  );
}

/** 本轮统计文本行（另含费用、耗时、工具次数、模型、状态徽标） */
function RoundStats({ stats: s, showModel = true, showNetSpeed = false }: { stats: RoundStatsData; showModel?: boolean; showNetSpeed?: boolean }) {
  const tr = useT();
  const statTitle = [
    `${tr("输入")} ${s.input} · ${tr("输出")} ${s.output}`,
    `${tr("缓存读取")} ${s.cacheRead} · ${tr("缓存写入")} ${s.cacheWrite}`,
    `${tr("费用")} $${s.cost.toFixed(6)}`,
    s.decodeSec === null ? "" : `${tr("解码耗时")} ${Number(s.decodeSec.toFixed(3))}s`,
    s.requestSec === null ? "" : `${tr("模型请求耗时")} ${Number(s.requestSec.toFixed(3))}s`,
    s.durationSec === null ? "" : `${tr("耗时")} ${s.durationSec}s`,
    s.model ? `${tr("模型")} ${s.model}` : "",
  ].filter(Boolean).join("\n");

  return (
    <div className="round-stats" title={statTitle}>
      {showNetSpeed && <NetSpeedStat />}
      {s.cost > 0 && (
        <span className="round-stat cost">${s.cost < 0.01 ? s.cost.toFixed(4) : s.cost.toFixed(3)}</span>
      )}
      {s.durationSec !== null && s.durationSec > 0 && (
        <span className="round-stat dur">{fmtDuration(s.durationSec)}</span>
      )}
      {s.toolCalls > 0 && (
        <span className={`round-stat tools ${s.toolErrors > 0 ? "has-err" : ""}`}>
          {s.toolErrors > 0 ? tr("{n} 次工具 · {e} 失败", { n: s.toolCalls, e: s.toolErrors }) : tr("{n} 次工具", { n: s.toolCalls })}
        </span>
      )}
      {showModel && s.model && <span className="round-stat model">{s.model}</span>}
      {s.stopReason === "length" && <span className="round-flag warn">{tr("已截断")}</span>}
      {s.stopReason === "aborted" && <span className="round-flag warn">{tr("已中止")}</span>}
      {s.stopReason === "error" && <span className="round-flag err">{tr("出错")}</span>}
    </div>
  );
}

function RoundFooter({
  meta,
  sessionFile,
  labels,
  busy = false,
  onBranchAt,
  onLabelsChanged,
}: {
  meta: RoundMeta;
  sessionFile: string | null;
  labels?: Record<string, string>;
  busy?: boolean;
  onBranchAt?: (entryId: string) => void;
  onLabelsChanged?: () => void;
}) {
  const tr = useT();
  const [savingLabel, setSavingLabel] = useState(false);
  const [labelErr, setLabelErr] = useState<string | null>(null);

  const s = meta.stats;
  const labelTargetId = meta.labelEntryId;
  const currentPiLabel = (labelTargetId && labels?.[labelTargetId]) || "";

  // 一键切换标签：未打标签时自动按本轮内容生成名称写入，已打标签时直接移除（无输入框）
  async function toggleLabel() {
    if (!sessionFile || !labelTargetId || savingLabel) return;
    setSavingLabel(true);
    setLabelErr(null);
    try {
      let nextValue = "";
      if (!currentPiLabel) {
        const base = (meta.suggestedLabel || tr("标记")).trim();
        const used = new Set(Object.values(labels ?? {}));
        nextValue = base;
        for (let seq = 2; used.has(nextValue); seq += 1) nextValue = `${base} ${seq}`;
      }
      await setSessionLabel(sessionFile, labelTargetId, nextValue);
      onLabelsChanged?.();
    } catch (e) {
      setLabelErr(String(e instanceof Error ? e.message : e));
    } finally {
      setSavingLabel(false);
    }
  }

  return (
    <div className="round-footer-block">
      <div className="round-end-bar">
        {meta.branchEntryId && onBranchAt && (
          <button
            type="button"
            className="round-branch-btn"
            title={tr("从这一轮之后分叉为新会话，原会话保持不变")}
            onClick={() => onBranchAt(meta.branchEntryId!)}
          >
            <GitBranchIcon size={12} />
            <span>{tr("分支")}</span>
          </button>
        )}
        {labelTargetId && sessionFile && (
          <button
            type="button"
            className={`round-label-btn ${currentPiLabel ? "on" : ""}`}
            title={busy ? tr("对话进行中，结束后可用") : currentPiLabel ? tr("当前标签：{name}（点击移除）", { name: currentPiLabel }) : tr("打标签（自动以本轮内容命名，写入会话标签并同步到顶部书签栏，再点一次移除）")}
            disabled={busy || savingLabel}
            onClick={() => void toggleLabel()}
          >
            <BookmarkIcon size={12} filled={Boolean(currentPiLabel)} />
            <span>{currentPiLabel || tr("标签")}</span>
          </button>
        )}
        <RoundStats stats={s} />
      </div>
      {s.errorMessage && (
        <div className="round-error" role="alert">
          <span className="round-error-label">{tr("模型调用出错")}</span>
          <span className="round-error-text">{formatModelError(s.errorMessage)}</span>
        </div>
      )}
      {labelErr && <div className="round-form-err">{labelErr}</div>}
    </div>
  );
}

interface PendingUserItem {
  id: string;
  text: string;
  status: "sending" | "sent";
  createdAt: number;
}

/** 该轮是否有需要展示的轮末信息栏（文件变更 / 分支 / 标签 / 统计 / 错误） */
function hasRoundFooter(meta: RoundMeta): boolean {
  return (
    meta.files.length > 0 ||
    Boolean(meta.branchEntryId) ||
    meta.stats.hasUsage ||
    meta.stats.toolCalls > 0 ||
    Boolean(meta.stats.errorMessage)
  );
}

interface MessageRowProps {
  m: Message;
  meta?: RoundMeta;
  sessionFile: string | null;
  labels?: Record<string, string>;
  bookmarked: boolean;
  /** 是否自动折叠思考过程与 bash 工具卡 */
  autoCollapse?: boolean;
  /** 所属轮次过程组已折叠：隐藏思考过程与工具卡，仅保留文本回复 */
  hideProcess?: boolean;
  cwd?: string | null;
  onFork?: (entryId: string) => void;
  onBranchAt?: (entryId: string) => void;
  onLabelsChanged?: () => void;
  onOpenFile?: (path: string, line?: number, endLine?: number) => void;
  onQuote?: (text: string) => void;
  onToggleBookmark: (entryId: string, name: string) => void;
}

const MessageRow = memo(function MessageRow({
  m,
  meta,
  sessionFile,
  labels,
  bookmarked,
  onFork,
  onBranchAt,
  onLabelsChanged,
  cwd,
  onOpenFile,
  onQuote,
  onToggleBookmark,
  msgIndex,
  autoCollapse = false,
  hideProcess = false,
}: MessageRowProps & { msgIndex?: number }) {
  const tr = useT();
  const lang = useLang();
  const [copied, setCopied] = useState(false);
  const entryId = m.entryId;
  const msgTime =
    m.kind === "user" || m.kind === "assistant" ? formatOutlineTime(m.timestamp, lang) : "";
  const actionable = m.kind === "user" || m.kind === "assistant";
  const copyText = actionable ? messageCopyText(m) : "";
  const handleCopy = useCallback(() => {
    if (!copyText) return;
    void copyToClipboard(copyText).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }, [copyText]);
  let body: React.ReactNode;
  if (m.kind === "user") {
    body = (
      <UserMessage
        text={m.text}
        images={m.images}
        entryId={m.entryId}
        pending={m.pending}
        onFork={onFork}
        copyText={copyText}
        copied={copied}
        onCopy={handleCopy}
      />
    );
  } else if (m.kind === "divider") {
    body = <EntryDivider label={m.label} detail={m.detail} tone={m.tone} />;
  } else {
    body = (
      <div className="assistant">
        {m.parts.map((part, partIndex) => {
          if (hideProcess && part.kind !== "text") return null;
          if (part.kind === "text") return <Markdown key={partIndex} text={part.text} onOpenFile={onOpenFile} />;
          if (part.kind === "thinking") return <ThinkingBlock key={partIndex} text={part.text} streaming={part.streaming} autoCollapse={autoCollapse} />;
          return <ToolRow key={part.id ?? partIndex} tool={part} autoCollapse={autoCollapse} />;
        })}
      </div>
    );
  }
  const isEmptyAssistant = m.kind === "assistant" && m.parts.length === 0;
  // 过程组折叠时，纯过程消息（没有文本回复）整条隐藏，但保留轮末统计与编辑文件卡片
  const hasTextPart = m.kind === "assistant" && m.parts.some((p) => p.kind === "text" && p.text.trim());
  const hideWhole = hideProcess && m.kind === "assistant" && !hasTextPart;
  return (
    <>
      {!isEmptyAssistant && !hideWhole && (
        <div className="msg-wrap" data-entry-id={entryId} data-msg-idx={msgIndex}>
          {body}
          {actionable && (entryId || copyText) && (
            <div className="msg-actions">
              {msgTime && <span className="msg-time">{msgTime}</span>}
              {copyText && (
                <button
                  type="button"
                  className={`msg-action ${copied ? "copied" : ""}`}
                  title={tr("复制消息")}
                  aria-label={tr("复制消息")}
                  onClick={handleCopy}
                >
                  {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                </button>
              )}
              {copyText && onQuote && (
                <button type="button" className="msg-action" title={tr("引用到输入框")} aria-label={tr("引用到输入框")} onClick={() => onQuote(copyText)}>
                  <ChatIcon size={12} />
                </button>
              )}
              {entryId && (
                <button
                  type="button"
                  className={`msg-action msg-bookmark ${bookmarked ? "on" : ""}`}
                  title={bookmarked ? tr("移除书签") : tr("添加书签")}
                  aria-label={bookmarked ? tr("移除书签") : tr("添加书签")}
                  aria-pressed={bookmarked}
                  onClick={() => onToggleBookmark(entryId, messagePreview(m))}
                >
                  <BookmarkIcon size={12} filled={bookmarked} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {meta && meta.files.length > 0 && <EditedFilesSection files={meta.files} onOpenFile={onOpenFile} cwd={cwd} />}
      {meta && hasRoundFooter(meta) && (
        // 历史轮次的标签不受本会话运行态限制：标签是追加写入的 label entry，
        // 运行中打标签不影响当前轮生成；只有正在进行中的当前轮由下方 stream-tail 单独禁用
        <RoundFooter meta={meta} sessionFile={sessionFile && !sessionFile.startsWith("local-draft:") ? sessionFile : null} labels={labels} onBranchAt={onBranchAt} onLabelsChanged={onLabelsChanged} />
      )}
    </>
  );
});

interface LiveStreamTailProps {
  streamKey: string | null;
  pendingOutgoing: PendingUserItem[];
  lastPersisted?: Message;
  viewingHistory: boolean;
  persistedToolIds: Set<string>;
  sessionFile: string | null;
  labels?: Record<string, string>;
  onFork?: (entryId: string) => void;
  onBranchAt?: (entryId: string) => void;
  onLabelsChanged?: () => void;
  onOpenFile?: (path: string, line?: number, endLine?: number) => void;
  onQuote?: (text: string) => void;
  onToggleBookmark: (entryId: string, name: string) => void;
  onContentGrow: () => void;
  autoCollapse?: boolean;
  /** 当前轮次过程组已折叠：隐藏实时思考与工具卡，只保留文本回复 */
  hideLiveProcess?: boolean;
  /** 实时文本回复刚出现时通知父组件折叠当前轮次过程组 */
  onLiveReply?: () => void;
}

/** 唯一订阅流式 store 的组件：token 与工具输出到达时只重渲染消息流末尾，不触碰 App 与历史消息 */
const LiveStreamTail = memo(function LiveStreamTail({
  streamKey,
  pendingOutgoing,
  lastPersisted,
  viewingHistory,
  persistedToolIds,
  sessionFile,
  labels,
  onFork,
  onBranchAt,
  onLabelsChanged,
  onOpenFile,
  onQuote,
  onToggleBookmark,
  onContentGrow,
  autoCollapse = false,
  hideLiveProcess = false,
  onLiveReply,
}: LiveStreamTailProps) {
  const live = useStreamTurn(viewingHistory ? null : streamKey);

  useEffect(() => {
    onContentGrow();
  }, [live.text, live.thinking, live.tools, onContentGrow]);

  // 实时文本回复首次出现时折叠当前轮次过程组（之后用户可手动展开）
  const hasLiveReply = Boolean(live.text.trim());
  const prevLiveReplyRef = useRef(false);
  useEffect(() => {
    if (hasLiveReply && !prevLiveReplyRef.current) onLiveReply?.();
    prevLiveReplyRef.current = hasLiveReply;
  }, [hasLiveReply, onLiveReply]);

  const lastPersistedText = lastPersisted?.kind === "assistant" ? lastPersisted.parts.map((p) => (p.kind === "text" ? p.text : "")).join("") : "";
  const lastPersistedThinking = lastPersisted?.kind === "assistant" ? lastPersisted.parts.map((p) => (p.kind === "thinking" ? p.text : "")).join("") : "";
  const liveDuplicate = Boolean(live.text || live.thinking) && lastPersisted?.kind === "assistant" && lastPersistedText.trim() === live.text.trim() && lastPersistedThinking.trim() === live.thinking.trim();
  const liveParts: Extract<Message, { kind: "assistant" }>["parts"] = [];
  // 已出现回复文本或开启自动折叠：思考过程与实时工具卡（如 bash）自动折叠，让回复内容成为焦点
  const hasReplyText = Boolean(live.text.trim());
  const replied = hasReplyText || autoCollapse;
  // 开启自动折叠时，最新一段仍在输出的思考例外保持可见，思考结束后再随过程组折叠
  if (live.thinking && !(hideLiveProcess && !live.thinkingActive)) {
    liveParts.push({ kind: "thinking", text: live.thinking, streaming: live.thinkingActive && !hasReplyText });
  }
  if (live.text) liveParts.push({ kind: "text", text: live.text });
  const liveMessage: Message | null = !viewingHistory && liveParts.length > 0 && !liveDuplicate ? { kind: "assistant", key: "live-assistant", parts: liveParts } : null;

  const visibleLiveTools = hideLiveProcess || viewingHistory ? [] : live.tools.filter((t) => !t.id || !persistedToolIds.has(t.id));
  const liveToolParts = replied ? visibleLiveTools.map((t) => (t.open ? { ...t, open: false } : t)) : visibleLiveTools;
  const liveToolsMessage: Message | null = liveToolParts.length > 0 ? { kind: "assistant", key: "live-tools", parts: liveToolParts } : null;
  const before = liveMessage ? pendingOutgoing.filter((o) => o.createdAt <= live.startedAt) : pendingOutgoing;
  const after = liveMessage ? pendingOutgoing.filter((o) => o.createdAt > live.startedAt) : [];

  const renderUser = (o: PendingUserItem) => (
    <MessageRow
      key={`out:${o.id}`}
      m={{ kind: "user", key: `out:${o.id}`, text: o.text, pending: o.status }}
      sessionFile={sessionFile}
      labels={labels}
      bookmarked={false}
      onFork={onFork}
      onBranchAt={onBranchAt}
      onLabelsChanged={onLabelsChanged}
      onOpenFile={onOpenFile}
      onQuote={onQuote}
      onToggleBookmark={onToggleBookmark}
      autoCollapse={autoCollapse}
    />
  );

  const sharedRowProps = {
    sessionFile,
    labels,
    bookmarked: false,
    autoCollapse,
    onFork,
    onBranchAt,
    onLabelsChanged,
    onOpenFile,
    onQuote,
    onToggleBookmark,
  };

  return (
    <>
      {before.map(renderUser)}
      {liveMessage && <MessageRow key="live-assistant" m={liveMessage} {...sharedRowProps} />}
      {liveToolsMessage && <MessageRow key="live-tools" m={liveToolsMessage} {...sharedRowProps} />}
      {after.map(renderUser)}
    </>
  );
});

interface ChatThreadProps {
  messages: Message[];
  liveStreamKey?: string | null;
  pendingOutgoing?: PendingUserItem[];
  lastPersisted?: Message;
  persistedToolIds?: Set<string>;
  onFork?: (entryId: string) => void;
  /** 在某轮对话末尾点击「分支」：从该 entry 之后创建新分支会话 */
  onBranchAt?: (entryId: string) => void;
  /** 当前会话的 sessionFile（.jsonl），用于写入 Pi 原生标签 */
  sessionFile?: string | null;
  /** Pi 标签写入成功后刷新会话详情 */
  onLabelsChanged?: () => void;
  /** 递增时表示用户主动发送了消息：强制滚到底部 */
  pinSignal?: number;
  /** 是否正在流式输出（用于“回到底部”提示文案） */
  streaming?: boolean;
  /** 当前运行状态：渲染在消息流末尾；null 表示空闲 */
  runStatus?: RunStatusKind | null;
  /** 当前会话 id：用于本地书签按会话持久化 */
  sessionId?: string | null;
  /** 当前查看的分支 leafId；null 表示跟随会话的当前分支（用于窗口化缓存 key） */
  viewLeaf?: string | null;
  /** 是否正在查看非当前的历史分支（只读） */
  viewingHistory?: boolean;
  /** pi 写入的 label（targetId -> 文本） */
  labels?: Record<string, string>;
  /** 当前会话工作目录：用于把每轮修改的文件路径显示为相对路径 */
  cwd?: string | null;
  /** 点击每轮编辑过的文件打开预览 */
  onOpenFile?: (path: string, line?: number, endLine?: number) => void;
  /** 引用消息到输入框 */
  onQuote?: (text: string) => void;
  /** 外部请求滚动到指定消息（如侧栏全文搜索结果） */
  jumpTarget?: { entryId: string; tick: number } | null;
  /** 是否自动折叠思考过程与 bash 工具卡 */
  autoCollapse?: boolean;
  /** 自定义正文字体（CSS font-family 列表）；空则继承界面字体 */
  chatFontFamily?: string;
  /** 消息流末尾的额外内容（如扩展 UI 请求卡片），随聊天整体滚动 */
  footer?: ReactNode;
  /** footer 的身份标识：变化时若此前贴底则滚到底部以露出新请求 */
  footerKey?: string | null;
}

function bookmarkStorageKey(sessionId: string) {
  return `pi-station:bookmarks:${sessionId}`;
}

function loadBookmarks(sessionId: string | null | undefined): Record<string, string> {
  if (!sessionId) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(bookmarkStorageKey(sessionId)) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function messageCopyText(m: Message): string {
  if (m.kind === "user") {
    const rest = replaceSessionRefsWithTokens(replaceSkillBlockWithCommand(m.text))
      .replace(/<file name="[^"]*">\n?[\s\S]*?\n?<\/file>\s*/g, "")
      .replace(/\[图片×\d+\]/g, "")
      .trim();
    return rest || m.text.trim();
  }
  if (m.kind === "assistant") {
    return m.parts
      .map((p) => (p.kind === "text" ? p.text : ""))
      .filter(Boolean)
      .join("\n\n")
      .trim();
  }
  return "";
}

function messagePreview(m: Message): string {
  if (m.kind === "user") {
    const rest = replaceSessionRefsWithTokens(replaceSkillBlockWithCommand(m.text))
      .replace(/<file name="[^"]*">\n?[\s\S]*?\n?<\/file>\s*/g, "")
      .replace(/\[图片×\d+\]/g, "")
      .trim();
    const line = rest.split("\n").find((l) => l.trim());
    return (line ?? "").trim().slice(0, 24) || "书签";
  }
  if (m.kind === "assistant") {
    for (const p of m.parts) {
      if (p.kind !== "text") continue;
      const line = p.text.split("\n").find((l) => l.trim());
      if (line) return line.trim().slice(0, 24);
    }
  }
  return "书签";
}

const EMPTY_ID_SET = new Set<string>();
const EMPTY_OUTGOING: PendingUserItem[] = [];

export function ChatThread({
  messages,
  chatFontFamily = "",
  liveStreamKey = null,
  pendingOutgoing = EMPTY_OUTGOING,
  lastPersisted,
  persistedToolIds = EMPTY_ID_SET,
  onFork,
  onBranchAt,
  sessionFile = null,
  onLabelsChanged,
  pinSignal = 0,
  streaming = false,
  runStatus = null,
  sessionId = null,
  viewLeaf = null,
  viewingHistory = false,
  labels,
  cwd = null,
  onOpenFile,
  onQuote,
  jumpTarget = null,
  autoCollapse = false,
  footer = null,
  footerKey = null,
}: ChatThreadProps) {
  const tr = useT();
  const lang = useLang();
  // 消息里文件链接（file:// 及行内代码路径）右键：在 Finder 显示 / 用默认应用打开
  const { openRevealMenu, menuElement: revealMenu } = useRevealInFinderMenu();
  function handleThreadContextMenu(e: ReactMouseEvent<HTMLDivElement>) {
    const link = (e.target as HTMLElement).closest?.("a.file-link") as HTMLAnchorElement | null;
    if (!link) return;
    const path = link.dataset.filePath;
    if (!path) return;
    openRevealMenu(e, revealCwdForPath(cwd, path), path);
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  // 记录聊天区上一次高度：底部请求卡片出现/收起会压缩聊天区，
  // 由此触发的 scroll 事件不代表用户上翻
  const lastClientHeightRef = useRef(0);
  const [atBottom, setAtBottom] = useState(true);
  const [localBookmarks, setLocalBookmarks] = useState<Record<string, string>>(() => loadBookmarks(sessionId));
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  // 每轮过程项（思考过程与工具调用）汇总：多个过程项合并为一个折叠组
  const processInfo = useMemo(() => buildRoundProcess(messages), [messages]);
  // 用户手动覆盖的轮次过程组折叠状态（key -> 是否折叠）；按会话持久化，切换会话后仍保留
  const [roundFold, setRoundFold] = useState<Record<string, boolean>>(() => loadRoundFold(sessionId));
  useEffect(() => {
    setRoundFold(loadRoundFold(sessionId));
  }, [sessionId]);
  const toggleRoundProcess = useCallback(
    (key: string) => {
      setRoundFold((prev) => {
        const summary = processInfo.byKey.get(key);
        const current = isRoundProcessCollapsed(summary, autoCollapse, prev[key]);
        const next = { ...prev, [key]: !current };
        saveRoundFold(sessionId, next);
        return next;
      });
    },
    [processInfo, autoCollapse, sessionId],
  );
  // 当前轮次（消息流最后一轮）的过程组折叠状态：同时作用于实时流式过程项
  // 有尚未落盘的新用户消息时，实时过程属于新轮次（还没有持久化摘要），不沿用上一轮的折叠状态
  const currentRound = pendingOutgoing.length > 0 ? undefined : processInfo.rounds[processInfo.rounds.length - 1];
  const currentRoundCollapsed = currentRound
    ? isRoundProcessCollapsed(currentRound, autoCollapse, roundFold[currentRound.key])
    : autoCollapse;
  const handleLiveReply = useCallback(() => {
    if (!currentRound) return;
    setRoundFold((prev) => (prev[currentRound.key] === true ? prev : { ...prev, [currentRound.key]: true }));
  }, [currentRound]);
  /** 划选引用：在消息流内选中一段文字后浮出「引用」按钮，把选区送进输入框 */
  const streamRef = useRef<HTMLDivElement>(null);
  const {
    popup: selectionPopup,
    capture: handleSelectionEnd,
    clear: clearSelectionQuote,
    apply: applySelectionQuote,
  } = useDomSelectionQuote({ root: streamRef, onQuote });
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null);
  const [railTops, setRailTops] = useState<Record<string, number>>({});
  const [hoverRailKey, setHoverRailKey] = useState<string | null>(null);
  const [railHover, setRailHover] = useState(false);
  const [railFocus, setRailFocus] = useState(false);
  const [railLocked, setRailLocked] = useState<boolean>(loadRailLocked);
  const railListRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement | null>(null);
  const railCloseTimer = useRef<number | null>(null);
  const [railHeight, setRailHeight] = useState(0);
  const outline = useMemo(() => buildOutline(messages), [messages]);
  // 菜单列出完整会话大纲（未加载进窗口的条目点击后自动扩窗跳转）；导航线只定位已渲染条目
  const { navigable: railItems, located: renderedRailItems } = useMemo(
    () => splitOutlineRail(outline, railTops),
    [outline, railTops],
  );
  const hasRail = renderedRailItems.length > 0;
  // 跟踪导航线容器高度，用于按像素距离合并过密的节点
  useEffect(() => {
    if (!hasRail) {
      setRailHeight(0);
      return;
    }
    const el = railRef.current;
    if (!el) return;
    const update = () => setRailHeight(el.clientHeight);
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasRail]);
  // 把屏幕上距离过近的节点合并成一个簇：长会话（AI 回复很多）时避免导航点糊成一片
  const railClusters = useMemo(() => {
    // 底部为锁定按钮预留空间，避免最后一个节点被按钮遮挡
    const maxPct = railHeight > 0 ? Math.min(98, Math.max(2, 100 - (36 / railHeight) * 100)) : 98;
    const placed = renderedRailItems
      .map((item) => ({
        item,
        pct: Math.min(maxPct, Math.max(2, railTops[item.entryId] ?? 50)),
      }))
      .sort((a, b) => a.pct - b.pct);
    const minGapPct = railHeight > 0 ? (12 / railHeight) * 100 : 0;
    const clusters: { pct: number; items: typeof railItems }[] = [];
    for (const { item, pct } of placed) {
      const last = clusters[clusters.length - 1];
      if (minGapPct > 0 && last && pct - last.pct < minGapPct) {
        last.items.push(item);
      } else {
        clusters.push({ pct, items: [item] });
      }
    }
    return clusters.map((cluster) => {
      // 合并簇优先以用户消息作为代表（蓝点），否则取簇内第一条
      const users = cluster.items.filter((i) => i.role === "user");
      const item = users.length > 0 ? users[users.length - 1]! : cluster.items[0]!;
      return {
        key: item.key,
        pct: cluster.pct,
        item,
        count: cluster.items.length,
        active: cluster.items.some((i) => i.entryId === activeOutlineId),
      };
    });
  }, [renderedRailItems, railTops, railHeight, activeOutlineId]);
  const coarsePointer = isCoarsePointer();
  // 触屏没有悬停：改为点击导航线节点/书签按钮切换大纲菜单，避免无法展开
  const [railTapOpen, setRailTapOpen] = useState(false);
  // 触屏上点按会同时触发 mouseenter/focus，不能再用 hover/focus 控制展开，否则菜单关不掉
  const railExpanded = !coarsePointer && !railLocked && (railHover || railFocus);
  const isRailExpanded = railExpanded || (coarsePointer && railTapOpen);
  const toggleRailLock = () => {
    if (coarsePointer) {
      cancelRailClose();
      setRailHover(false);
      setRailFocus(false);
      setRailTapOpen((v) => !v);
      return;
    }
    const next = !railLocked;
    setRailLocked(next);
    saveRailLocked(next);
    // 解锁后释放按钮焦点，避免 railFocus 让导航继续保持展开
    if (!next) {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.closest(".msg-rail")) active.blur();
    }
  };
  const cancelRailClose = () => {
    if (railCloseTimer.current !== null) {
      window.clearTimeout(railCloseTimer.current);
      railCloseTimer.current = null;
    }
  };
  const openRailHover = () => {
    cancelRailClose();
    setRailHover(true);
  };
  const closeRailHoverSoon = () => {
    cancelRailClose();
    railCloseTimer.current = window.setTimeout(() => {
      railCloseTimer.current = null;
      setRailHover(false);
      setHoverRailKey(null);
    }, 200);
  };
  useEffect(
    () => () => {
      if (railCloseTimer.current !== null) window.clearTimeout(railCloseTimer.current);
    },
    [],
  );

  // 外部跳转请求（侧栏搜索命中）：复用书签的滚动高亮
  useEffect(() => {
    if (jumpTarget?.entryId) setScrollTarget(jumpTarget.entryId);
  }, [jumpTarget?.tick]);

  // 切换会话时载入该会话的本地书签
  useEffect(() => {
    setLocalBookmarks(loadBookmarks(sessionId));
    cancelRailClose();
    setHoverRailKey(null);
    setRailHover(false);
    setRailFocus(false);
    setRailTapOpen(false);
  }, [sessionId]);

  // 切换会话时回到新会话底部（此前切换会卸载重挂 ChatThread，缓存后需要显式重置）
  useEffect(() => {
    pinnedRef.current = true;
    setAtBottom(true);
    const el = scrollRef.current;
    if (el) {
      lastClientHeightRef.current = el.clientHeight;
      el.scrollTop = el.scrollHeight;
    }
  }, [sessionId]);

  // 聊天区高度变化（如底部确认/选择卡片出现、收起）时，若此前贴底则继续保持贴底，
  // 避免浏览器滚动锚定把视口留在原处、却显示“回到底部”提示
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    lastClientHeightRef.current = el.clientHeight;
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight;
      if (h === lastClientHeightRef.current) return;
      lastClientHeightRef.current = h;
      if (pinnedRef.current) {
        el.scrollTop = el.scrollHeight;
        setAtBottom(true);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    try {
      const entries = Object.entries(localBookmarks);
      if (entries.length === 0) localStorage.removeItem(bookmarkStorageKey(sessionId));
      else localStorage.setItem(bookmarkStorageKey(sessionId), JSON.stringify(localBookmarks));
    } catch {
      // 本地存储不可用时忽略
    }
  }, [sessionId, localBookmarks]);

  // 树状导航线：滚动时跟踪当前阅读位置，高亮对应节点
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let raf = 0;
    const compute = () => {
      raf = 0;
      const base = root.getBoundingClientRect().top + 64;
      let current: string | null = null;
      for (const n of root.querySelectorAll<HTMLElement>("[data-entry-id]")) {
        if (n.getBoundingClientRect().top <= base) current = n.getAttribute("data-entry-id");
        else break;
      }
      setActiveOutlineId(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    compute();
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [outline.length]);

  // 测量每条消息在滚动内容中的相对位置，映射到右侧导航线上的节点
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const total = root.scrollHeight;
      if (!total) return;
      const rootTop = root.getBoundingClientRect().top - root.scrollTop;
      const next: Record<string, number> = {};
      for (const n of root.querySelectorAll<HTMLElement>("[data-entry-id]")) {
        const id = n.getAttribute("data-entry-id");
        if (!id) continue;
        const top = n.getBoundingClientRect().top - rootTop;
        next[id] = Math.min(100, Math.max(0, (top / total) * 100));
      }
      setRailTops((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === next[k])) return prev;
        return next;
      });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    schedule();
    const stream = root.querySelector(".stream");
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (ro) {
      if (stream) ro.observe(stream);
      ro.observe(root);
    }
    const mo = stream ? new MutationObserver(schedule) : null;
    if (mo && stream) mo.observe(stream, { childList: true, subtree: true, characterData: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [sessionId]);

  // 导航线列表展开时按 Esc 收起
  useEffect(() => {
    if (!isRailExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const active = document.activeElement as HTMLElement | null;
      cancelRailClose();
      setRailHover(false);
      setRailFocus(false);
      setRailTapOpen(false);
      setHoverRailKey(null);
      if (active && active.closest(".msg-rail")) active.blur();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isRailExpanded]);

  // 触屏：点击导航线以外区域时收起大纲菜单
  useEffect(() => {
    if (!coarsePointer || !railTapOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const rail = railRef.current;
      if (rail && e.target instanceof Node && rail.contains(e.target)) return;
      setRailTapOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [coarsePointer, railTapOpen]);

  // 列表展开时把当前阅读位置（或悬停节点）对应的条目滚动到可见区域
  useEffect(() => {
    if (!isRailExpanded) return;
    const list = railListRef.current;
    if (!list) return;
    const targetId = hoverRailKey
      ? railItems.find((i) => i.key === hoverRailKey)?.entryId
      : activeOutlineId;
    if (!targetId) return;
    for (const el of list.querySelectorAll<HTMLElement>("[data-rail-entry]")) {
      if (el.getAttribute("data-rail-entry") !== targetId) continue;
      el.scrollIntoView({ block: "nearest" });
      break;
    }
  }, [isRailExpanded, hoverRailKey, activeOutlineId, railItems]);

  const isNearBottom = (el: HTMLDivElement) =>
    el.scrollHeight - el.scrollTop - el.clientHeight < 48;

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!footerKey) return;
    const el = scrollRef.current;
    if (!el) return;
    // 新请求出现时贴底，让卡片完整露出
    pinnedRef.current = true;
    setAtBottom(true);
    const raf = requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [footerKey]);

  useEffect(() => {
    if (pinSignal <= 0) return;
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    setAtBottom(true);
    // 等新消息渲染进 DOM 后再滚到底
    const raf = requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [pinSignal]);

  // 长会话窗口化：默认只渲染末尾 INITIAL_WINDOW 条；展开更早消息时一次回退一批并滚动到新窗口起点
  const windowKey = `${sessionId ?? ""}:${viewLeaf ?? ""}`;
  const [winState, setWinState] = useState<{ key: string; start: number; auto: boolean }>(() => ({
    key: windowKey,
    start: Math.max(0, messages.length - INITIAL_WINDOW),
    auto: true,
  }));
  const windowStart = Math.min(
    Math.max(0, winState.key === windowKey ? winState.start : Math.max(0, messages.length - INITIAL_WINDOW)),
    messages.length,
  );
  const earlierScrollRef = useRef<{ idx: number; top: number | null } | null>(null);

  useEffect(() => {
    setWinState((prev) => {
      const desired = Math.max(0, messages.length - INITIAL_WINDOW);
      if (prev.key !== windowKey) return { key: windowKey, start: desired, auto: true };
      // 仍处于贴底自动跟随状态时，窗口始终对齐最新消息尾部（异步加载历史时不闪全量）
      if (prev.auto && pinnedRef.current) {
        return prev.start === desired ? prev : { ...prev, start: desired };
      }
      const clamped = Math.min(prev.start, messages.length);
      return clamped === prev.start ? prev : { ...prev, start: clamped };
    });
  }, [windowKey, messages]);

  useLayoutEffect(() => {
    const target = earlierScrollRef.current;
    if (!target) return;
    earlierScrollRef.current = null;
    const root = scrollRef.current;
    if (!root) return;
    const node = root.querySelector<HTMLElement>(`[data-msg-idx="${target.idx}"]`);
    if (!node) return;
    if (target.top === null) {
      // 跳到目标消息顶部
      const offset = node.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
      root.scrollTop = Math.max(0, offset - 12);
    } else {
      // 保持目标消息在加载前的视口位置，避免页面跳动
      const delta = node.getBoundingClientRect().top - target.top;
      if (delta !== 0) root.scrollTop += delta;
    }
  }, [windowStart]);

  function loadEarlierMessages() {
    pinnedRef.current = false;
    setAtBottom(false);
    const nextStart = earlierWindowStart(messages, windowStart, WINDOW_CHUNK);
    earlierScrollRef.current = { idx: nextStart, top: null };
    setWinState({
      key: windowKey,
      start: nextStart,
      auto: false,
    });
  }

  function loadAllMessages() {
    const root = scrollRef.current;
    const first = root?.querySelector<HTMLElement>("[data-msg-idx]");
    pinnedRef.current = false;
    setAtBottom(false);
    earlierScrollRef.current = first && windowStart > 0
      ? { idx: Number(first.getAttribute("data-msg-idx")), top: first.getBoundingClientRect().top }
      : { idx: 0, top: null };
    setWinState({ key: windowKey, start: 0, auto: false });
  }

  // 书签/搜索跳转：滚动到对应消息并短暂高亮；若目标在折叠窗口之外，先扩窗把它渲染出来
  useEffect(() => {
    if (!scrollTarget) return;
    const root = scrollRef.current;
    if (!root) return;
    let target: Element | null = null;
    for (const n of root.querySelectorAll("[data-entry-id]")) {
      if (n.getAttribute("data-entry-id") === scrollTarget) target = n;
    }
    if (!target) {
      if (messages.length > 0) {
        const idx = messages.findIndex((m) => m.entryId === scrollTarget);
        if (idx >= 0 && idx < windowStart) {
          pinnedRef.current = false;
          setWinState({ key: windowKey, start: Math.max(0, idx - 4), auto: false });
          return;
        }
        if (idx >= 0) {
          // 目标消息被轮次过程组折叠隐藏：先展开该轮再滚动
          const rk = processInfo.roundKeyOf[idx];
          if (rk && isRoundProcessCollapsed(processInfo.byKey.get(rk), autoCollapse, roundFold[rk])) {
            setRoundFold((prev) => ({ ...prev, [rk]: false }));
            return;
          }
        }
        setScrollTarget(null);
      }
      return;
    }
    const node = target as HTMLElement;
    pinnedRef.current = false;
    setAtBottom(false);
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.add("flash");
    window.setTimeout(() => node.classList.remove("flash"), 1800);
    setScrollTarget(null);
  }, [scrollTarget, messages, windowStart, windowKey, processInfo, autoCollapse, roundFold]);

  function jumpToBottom() {
    const el = scrollRef.current;
    pinnedRef.current = true;
    setAtBottom(true);
    if (el) el.scrollTop = el.scrollHeight;
  }

  useEffect(() => {
    clearSelectionQuote();
  }, [sessionId, clearSelectionQuote]);

  // 每轮对话的轮末元数据（修改文件与 diff、token/费用/工具统计、分支/标签锚点 entryId）
  const roundMeta = useMemo(() => buildRoundMeta(messages, cwd), [messages, cwd]);
  // 会话运行状态：历史轮次的编辑文件卡片始终保留，当前轮由下方 stream-tail 实时展示
  const sessionRunning = streaming || runStatus !== null;

  const toggleBookmark = useCallback((entryId: string, name: string) => {
    setLocalBookmarks((prev) => {
      const next = { ...prev };
      if (next[entryId]) delete next[entryId];
      else next[entryId] = name;
      return next;
    });
  }, []);
  // 顶部标签栏的移除：pi 标签写回空 label，本地书签直接从本地存储删除
  const [removingBookmark, setRemovingBookmark] = useState<string | null>(null);
  const [bookmarkErr, setBookmarkErr] = useState<string | null>(null);
  async function removeBookmark(item: { id: string; pi: boolean }) {
    setBookmarkErr(null);
    if (!item.pi) {
      setLocalBookmarks((prev) => {
        if (!(item.id in prev)) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    if (!sessionFile || sessionFile.startsWith("local-draft:")) return;
    setRemovingBookmark(item.id);
    try {
      await setSessionLabel(sessionFile, item.id, "");
      onLabelsChanged?.();
    } catch (e) {
      setBookmarkErr(String(e instanceof Error ? e.message : e));
    } finally {
      setRemovingBookmark((cur) => (cur === item.id ? null : cur));
    }
  }
  const canRemovePiLabel = Boolean(sessionFile && !sessionFile.startsWith("local-draft:"));

  const handleContentGrow = useCallback(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, []);

  const presentEntryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of messages) {
      if ((m.kind === "user" || m.kind === "assistant") && m.entryId) ids.add(m.entryId);
    }
    return ids;
  }, [messages]);

  const bookmarkItems = useMemo(() => {
    const items: { id: string; name: string; pi: boolean }[] = [];
    const seen = new Set<string>();
    for (const [id, name] of Object.entries(labels ?? {})) {
      if (!presentEntryIds.has(id) || !name) continue;
      seen.add(id);
      items.push({ id, name, pi: true });
    }
    for (const [id, name] of Object.entries(localBookmarks)) {
      if (seen.has(id) || !presentEntryIds.has(id)) continue;
      items.push({ id, name, pi: false });
    }
    return items;
  }, [labels, localBookmarks, presentEntryIds]);

  const showToolbar = bookmarkItems.length > 0;
  // 运行中把当前轮的信息栏固定在消息流最末尾，
  // 避免它挂在已持久化的中间消息后面、被后续流式输出顶到前面
  const lastMessage = messages[messages.length - 1];
  const lastRoundMeta = messages.length > 0 ? roundMeta.get(messages.length - 1) : undefined;
  const deferredMeta =
    sessionRunning &&
    !viewingHistory &&
    pendingOutgoing.length === 0 &&
    lastMessage?.kind === "assistant" &&
    lastMessage.entryId &&
    lastRoundMeta && hasRoundFooter(lastRoundMeta)
      ? lastRoundMeta
      : null;
  // 每个轮次只渲染一次过程组头（放在该轮首条 assistant 消息之前）
  const renderedRoundHeads = new Set<string>();

  return (
    <div className="chat-wrap" onContextMenu={handleThreadContextMenu}>
      <div className="chat-body">
        <div className="chat-main">
          {showToolbar && (
            <div className="chat-toolbar">
              <fieldset className="bookmark-bar" aria-label={tr("书签")}>
                  <BookmarkIcon size={12} className="bookmark-bar-icon" />
                  {bookmarkItems.map((b) => (
                    <span
                      key={b.id}
                      className={`bookmark-pill ${b.pi ? "pi" : ""}`}
                    >
                      <button
                        type="button"
                        className="bookmark-pill-label"
                        title={b.pi ? tr("pi 标签：{name}", { name: b.name }) : tr("本地书签：{name}", { name: b.name })}
                        onClick={() => setScrollTarget(b.id)}
                      >
                        {b.name}
                      </button>
                      {(!b.pi || canRemovePiLabel) && (
                        <button
                          type="button"
                          className="bookmark-pill-remove"
                          title={tr("移除标签：{name}", { name: b.name })}
                          aria-label={tr("移除标签：{name}", { name: b.name })}
                          disabled={removingBookmark === b.id}
                          onClick={() => void removeBookmark(b)}
                        >
                          <CloseIcon size={10} />
                        </button>
                      )}
                    </span>
                  ))}
              </fieldset>
              {bookmarkErr && <span className="bookmark-err" role="alert">{bookmarkErr}</span>}
            </div>
          )}
          <div className="chat-stage">
          <div
          className="scroll"
          ref={scrollRef}
        onMouseUp={handleSelectionEnd}
        onKeyUp={handleSelectionEnd}
        onScroll={(e) => {
          const el = e.currentTarget;
          // 容器高度变化引起的滚动（卡片出现/收起导致浏览器调整 scrollTop）不算用户上翻
          if (lastClientHeightRef.current && el.clientHeight !== lastClientHeightRef.current) {
            lastClientHeightRef.current = el.clientHeight;
            if (pinnedRef.current) {
              el.scrollTop = el.scrollHeight;
              setAtBottom(true);
              return;
            }
          }
          const near = isNearBottom(el);
          pinnedRef.current = near;
          setAtBottom(near);
          clearSelectionQuote();
        }}
      >
        <div
          className="stream"
          ref={streamRef}
          style={chatFontFamily ? ({ "--font-sans": chatFontFamily } as CSSProperties) : undefined}
        >
          {windowStart > 0 && (
            <div className="load-earlier-wrap">
              <button type="button" className="load-earlier-btn" onClick={loadEarlierMessages}>
                {tr("加载更早的消息（还有 {n} 条）", { n: windowStart })}
              </button>
              <button type="button" className="load-earlier-btn" onClick={loadAllMessages}>
                {tr("加载全部")}
              </button>
            </div>
          )}
          {messages.slice(windowStart).map((m, offset) => {
            const index = windowStart + offset;
            const roundKey = processInfo.roundKeyOf[index] ?? null;
            const summary = roundKey ? processInfo.byKey.get(roundKey) : undefined;
            const roundCollapsed = roundKey && summary
              ? isRoundProcessCollapsed(summary, autoCollapse, roundFold[roundKey])
              : false;
            const showRoundHead = Boolean(
              m.kind === "assistant" &&
              roundKey &&
              summary &&
              summary.thinking + summary.tools > 0 &&
              !renderedRoundHeads.has(roundKey),
            );
            if (showRoundHead && roundKey) renderedRoundHeads.add(roundKey);
            return (
            <Fragment key={m.key ?? `${m.kind}-${index}`}>
            {showRoundHead && roundKey && summary && (
              <ProcessGroupHead
                summary={summary}
                collapsed={roundCollapsed}
                onToggle={() => toggleRoundProcess(roundKey)}
              />
            )}
            <MessageRow
              msgIndex={index}
              cwd={cwd}
              m={m}
              meta={deferredMeta && index === messages.length - 1 ? undefined : roundMeta.get(index)}
              sessionFile={sessionFile}
              labels={labels}
              bookmarked={(m.kind === "user" || m.kind === "assistant") && m.entryId ? Boolean(localBookmarks[m.entryId]) : false}
              onFork={onFork}
              onBranchAt={onBranchAt}
              onLabelsChanged={onLabelsChanged}
              onOpenFile={onOpenFile}
              onQuote={onQuote}
              onToggleBookmark={toggleBookmark}
              autoCollapse={autoCollapse}
              hideProcess={roundCollapsed}
            />
            </Fragment>
            );
          })}
          <LiveStreamTail
            streamKey={liveStreamKey}
            pendingOutgoing={pendingOutgoing}
            lastPersisted={lastPersisted}
            viewingHistory={viewingHistory}
            persistedToolIds={persistedToolIds}
            sessionFile={sessionFile}
            labels={labels}
            onFork={onFork}
            onBranchAt={onBranchAt}
            onLabelsChanged={onLabelsChanged}
            onOpenFile={onOpenFile}
            onQuote={onQuote}
            onToggleBookmark={toggleBookmark}
            onContentGrow={handleContentGrow}
            autoCollapse={autoCollapse}
            hideLiveProcess={currentRoundCollapsed}
            onLiveReply={handleLiveReply}
          />
          {(runStatus || deferredMeta) && (
            runStatus && deferredMeta && !deferredMeta.stats.errorMessage ? (
              <div className="run-status-bar">
                <RunStatusLine kind={runStatus} />
                <RoundStats stats={deferredMeta.stats} showModel={false} showNetSpeed={runStatus !== "compacting"} />
              </div>
            ) : (
              <div className="stream-tail">
                {runStatus && <RunStatusLine kind={runStatus} />}
                {deferredMeta && (
                  <RoundFooter
                    meta={deferredMeta}
                    sessionFile={sessionFile && !sessionFile.startsWith("local-draft:") ? sessionFile : null}
                    labels={labels}
                    busy={sessionRunning}
                    onBranchAt={onBranchAt}
                    onLabelsChanged={onLabelsChanged}
                  />
                )}
              </div>
            )
          )}
          {footer}
        </div>
      </div>
        {hasRail && (
          <nav
            ref={railRef}
            className={`msg-rail${isRailExpanded ? " open" : ""}`}
            aria-label={tr("会话时间线")}
            onMouseEnter={coarsePointer ? undefined : openRailHover}
            onMouseLeave={coarsePointer ? undefined : closeRailHoverSoon}
            onFocus={coarsePointer ? undefined : () => {
              cancelRailClose();
              setRailFocus(true);
            }}
            onBlur={coarsePointer ? undefined : (e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRailFocus(false);
            }}
          >
            <div className="msg-rail-line" aria-hidden="true" />
            {railClusters.map((cluster) => {
              const id = cluster.item.entryId;
              if (!id) return null;
              const roleLabel = cluster.item.role === "user" ? tr("你") : tr("助手");
              const label = `${roleLabel}: ${cluster.item.preview || tr("(无内容)")}${cluster.count > 1 ? ` (+${cluster.count - 1})` : ""}`;
              return (
                <button
                  key={cluster.key}
                  type="button"
                  className={`rail-node ${cluster.item.role}${cluster.active ? " active" : ""}${cluster.count > 1 ? " merged" : ""}`}
                  style={{ top: `${cluster.pct}%` }}
                  aria-label={label}
                  title={label}
                  aria-current={cluster.active ? "true" : undefined}
                  onMouseEnter={() => setHoverRailKey(cluster.key)}
                  onFocus={() => setHoverRailKey(cluster.key)}
                  onClick={() => {
                    if (coarsePointer) {
                      if (!isRailExpanded) {
                        setHoverRailKey(cluster.key);
                        setRailTapOpen(true);
                        return;
                      }
                      setScrollTarget(id);
                      setRailTapOpen(false);
                      return;
                    }
                    setScrollTarget(id);
                  }}
                />
              );
            })}
            <button
              type="button"
              className={`rail-lock${railLocked || (coarsePointer && railTapOpen) ? " on" : ""}`}
              aria-label={coarsePointer ? tr("会话导航") : railLocked ? tr("解锁会话导航") : tr("锁定会话导航")}
              aria-pressed={coarsePointer ? railTapOpen : railLocked}
              title={coarsePointer ? tr("会话导航") : railLocked ? tr("解锁会话导航") : tr("锁定会话导航")}
              onClick={toggleRailLock}
            >
              {coarsePointer ? <BookmarkIcon size={13} /> : railLocked ? <LockIcon size={14} /> : <LockOpenIcon size={14} />}
            </button>
            {isRailExpanded && (
              <div className="rail-menu" role="dialog" aria-label={tr("会话导航")} onMouseEnter={coarsePointer ? undefined : openRailHover}>
                <div className="rail-menu-head">
                  <span className="rail-menu-title">{tr("会话导航")}</span>
                  <span className="rail-menu-count">{railItems.length}</span>
                  {coarsePointer && (
                    <button
                      type="button"
                      className="rail-menu-close"
                      aria-label={tr("关闭会话大纲")}
                      title={tr("关闭会话大纲")}
                      onClick={() => setRailTapOpen(false)}
                    >
                      <CloseIcon size={14} />
                    </button>
                  )}
                </div>
                {windowStart > 0 && (
                  <div className="rail-menu-earlier-row">
                    <button
                      type="button"
                      className="rail-menu-earlier"
                      onClick={(e) => {
                        loadEarlierMessages();
                        if (e.detail > 0) e.currentTarget.blur();
                      }}
                    >
                      {tr("加载更早的消息（还有 {n} 条）", { n: windowStart })}
                    </button>
                    <button
                      type="button"
                      className="rail-menu-earlier"
                      onClick={(e) => {
                        loadAllMessages();
                        if (e.detail > 0) e.currentTarget.blur();
                      }}
                    >
                      {tr("加载全部")}
                    </button>
                  </div>
                )}
                <div className="rail-menu-list" ref={railListRef}>
                  {railItems.map((item) => {
                    const id = item.entryId;
                    const active = id === activeOutlineId;
                    const focused = item.key === hoverRailKey;
                    const time = formatOutlineTime(item.timestamp, lang);
                    const loaded = id in railTops;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`rail-menu-item ${item.role}${focused || (!hoverRailKey && active) ? " active" : ""}${loaded ? "" : " unloaded"}`}
                        data-rail-entry={id}
                        onClick={(e) => {
                          setScrollTarget(id);
                          if (coarsePointer) setRailTapOpen(false);
                          if (e.detail > 0) e.currentTarget.blur();
                        }}
                      >
                        <span className="rail-menu-text">{item.preview || tr("(无内容)")}</span>
                        {time && <span className="rail-menu-time">{time}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </nav>
        )}
      </div>
        </div>
      </div>
      {selectionPopup && onQuote && (
        <SelectionQuoteButton popup={selectionPopup} onQuote={applySelectionQuote} />
      )}
      {revealMenu}
      {!atBottom && (
        <button type="button" className="scroll-jump" onClick={jumpToBottom} title={tr("回到底部")}>
          <ArrowDownIcon size={14} />
          {streaming ? tr("有输出，回到底部") : tr("回到底部")}
        </button>
      )}
    </div>
  );
}
