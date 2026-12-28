import { useEffect, useMemo, useState } from "react";
import {
  rpcSessionStats,
  rpcSetAutoCompaction,
  rpcSetAutoRetry,
  rpcState,
  type SessionStats,
} from "../api";
import {
  DEFAULT_COMPACTION_SETTINGS,
  contextLevelOf,
  loadCompactionSettings,
  usableContextTokens,
  type CompactionSettings,
} from "../compactionSettings";
import {
  buildContextStructure,
  fmtCost,
  fmtTokens,
  type ContextCategoryKey,
  type ContextStructureItem,
} from "../contextStructure";
import { useT } from "../i18n";
import { CompressIcon } from "./Icons";
import type { RawEntry, UsageTotals } from "../types";

export interface ContextStructurePaneProps {
  cwd: string | null;
  sessionFile?: string | null;
  entries: RawEntry[];
  tokens?: number | null;
  contextWindow?: number | null;
  usage?: UsageTotals | null;
  modelLabel?: string;
  title?: string;
  sessionId?: string;
  refreshKey?: number;
  /** 正在查看历史分支：忽略活动分支的精确占用，按该分支 entries 估算 */
  viewingHistory?: boolean;
  branchName?: string;
  running?: boolean;
  compacting?: boolean;
  onCompact?: (instructions?: string) => void | Promise<void>;
  onJumpToEntry?: (entryId: string) => void;
}

const CATEGORY_ORDER: ContextCategoryKey[] = ["sys", "turn", "tool", "result", "file", "summary"];
const CATEGORY_LABEL: Record<ContextCategoryKey, string> = {
  sys: "系统与工具",
  turn: "会话内容",
  tool: "工具调用",
  result: "工具结果",
  file: "文件引用",
  summary: "摘要",
};
const TOP_LIMIT = 8;
const TURN_LIMIT = 20;

export function ContextStructurePane({
  cwd,
  sessionFile = null,
  entries,
  tokens = null,
  contextWindow: windowProp = null,
  usage = null,
  refreshKey = 0,
  viewingHistory = false,
  branchName = "",
  running = false,
  compacting = false,
  onCompact,
  onJumpToEntry,
}: ContextStructurePaneProps) {
  const tr = useT();
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [autoCompaction, setAutoCompaction] = useState<boolean | null>(null);
  const [autoRetry, setAutoRetry] = useState<boolean | null>(null);
  const [compaction, setCompaction] = useState<CompactionSettings>({ ...DEFAULT_COMPACTION_SETTINGS });
  const [error, setError] = useState<string | null>(null);
  const [showAllItems, setShowAllItems] = useState(false);
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [compactFormOpen, setCompactFormOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const canRpc = Boolean(cwd && sessionFile);

  useEffect(() => {
    setStats(null);
    setAutoCompaction(null);
    setAutoRetry(null);
    setError(null);
    setShowAllItems(false);
    setOpenItemId(null);
    setCompactFormOpen(false);
    setInstructions("");
    setSubmitting(false);
  }, [cwd, sessionFile]);

  // 读取 pi 的 compaction 配置（reserveTokens / keepRecentTokens），用于按 pi 的阈值判断自动压缩
  useEffect(() => {
    let alive = true;
    loadCompactionSettings(cwd)
      .then((s) => {
        if (alive) setCompaction(s);
      })
      .catch(() => {
        // 读取失败时保留 pi 默认值
      });
    return () => {
      alive = false;
    };
  }, [cwd]);

  useEffect(() => {
    if (!cwd || !sessionFile) return;
    let alive = true;
    Promise.all([rpcSessionStats(cwd, sessionFile), rpcState(cwd, sessionFile).catch(() => null)])
      .then(([data, st]) => {
        if (!alive) return;
        setStats(data);
        if (st && typeof st.autoCompactionEnabled === "boolean") setAutoCompaction(st.autoCompactionEnabled);
        // pi 的 get_state 不返回 autoRetryEnabled（但支持 set_auto_retry）：按默认开启兜底
        if (st && typeof st.autoRetryEnabled === "boolean") setAutoRetry(st.autoRetryEnabled);
        else setAutoRetry((prev) => prev ?? true);
        setError(null);
      })
      .catch(() => {
        // RPC 不可用时仍展示基于 entries 的本地估算，不打断页面
      });
    return () => {
      alive = false;
    };
  }, [cwd, sessionFile, refreshKey]);

  async function toggleAutoCompaction() {
    if (!cwd || !sessionFile || autoCompaction === null) return;
    const next = !autoCompaction;
    setAutoCompaction(next);
    try {
      await rpcSetAutoCompaction(cwd, sessionFile, next);
    } catch (e: unknown) {
      setAutoCompaction(!next);
      setError(String(e));
    }
  }

  async function toggleAutoRetry() {
    if (!cwd || !sessionFile || autoRetry === null) return;
    const next = !autoRetry;
    setAutoRetry(next);
    try {
      await rpcSetAutoRetry(cwd, sessionFile, next);
    } catch (e: unknown) {
      setAutoRetry(!next);
      setError(String(e));
    }
  }

  // 历史分支不能沿用活动分支的 RPC 精确占用，改用该分支 entries 的估算
  const exactTokens = viewingHistory ? null : (stats?.contextUsage?.tokens ?? null);
  const currentTokens = exactTokens ?? (viewingHistory ? null : tokens) ?? null;
  const windowSize = viewingHistory ? windowProp : (stats?.contextUsage?.contextWindow ?? windowProp);

  const structure = useMemo(
    () => buildContextStructure(entries, { tokens: currentTokens }),
    [entries, currentTokens],
  );

  const shownTokens = currentTokens ?? structure.totalTokens;
  const percent =
    windowSize && shownTokens != null ? Math.min(100, Math.round((shownTokens / windowSize) * 100)) : null;
  const remaining = windowSize && shownTokens != null ? Math.max(0, windowSize - shownTokens) : null;
  const usable = usableContextTokens(windowSize, compaction.reserveTokens);
  const level = contextLevelOf(shownTokens, windowSize, compaction.reserveTokens);
  const thresholdPct =
    windowSize && usable != null ? (usable / windowSize) * 100 : null;
  const showThreshold = thresholdPct != null && thresholdPct > 0 && thresholdPct < 100;
  const reachedThreshold = usable != null && shownTokens >= usable;

  const catTokens = useMemo(() => {
    const out: Record<ContextCategoryKey, number> = { sys: 0, tool: 0, file: 0, result: 0, turn: 0, summary: 0 };
    for (const c of structure.categories) out[c.key] = c.tokens;
    return out;
  }, [structure.categories]);

  const catPct = useMemo(() => {
    const out: Record<ContextCategoryKey, number> = { sys: 0, tool: 0, file: 0, result: 0, turn: 0, summary: 0 };
    for (const c of structure.categories) out[c.key] = c.pct;
    return out;
  }, [structure.categories]);

  const topItems = structure.items;
  const visibleTopItems = showAllItems ? topItems : topItems.slice(0, TOP_LIMIT);

  const recentTurns = useMemo(
    () => structure.turns.filter((t) => t.tokens > 0).slice(-TURN_LIMIT),
    [structure.turns],
  );
  const maxTurnTokens = useMemo(
    () => Math.max(1, ...recentTurns.map((t) => t.tokens)),
    [recentTurns],
  );

  // 用量统计：历史分支用该分支 entries 汇总；活动分支优先 RPC，回退到 props / entries 汇总
  const metrics = useMemo(() => {
    if (viewingHistory) {
      const u = structure.usage;
      if (!u) return null;
      const denom = u.input + u.cacheRead + u.cacheWrite;
      return {
        input: u.input,
        output: u.output,
        cacheRead: u.cacheRead,
        cacheWrite: u.cacheWrite,
        total: u.totalTokens,
        cost: u.cost,
        cacheHit: denom > 0 ? Math.round((u.cacheRead / denom) * 100) : null,
        messages: null,
        toolCalls: null,
      };
    }
    if (stats) {
      const t = stats.tokens;
      const input = t?.input ?? 0;
      const output = t?.output ?? 0;
      const cacheRead = t?.cacheRead ?? 0;
      const cacheWrite = t?.cacheWrite ?? 0;
      const total = t?.total ?? input + output + cacheRead + cacheWrite;
      const denom = input + cacheRead + cacheWrite;
      return {
        input,
        output,
        cacheRead,
        cacheWrite,
        total,
        cost: stats.cost ?? 0,
        cacheHit: denom > 0 ? Math.round((cacheRead / denom) * 100) : null,
        messages: stats.totalMessages ?? null,
        toolCalls: stats.toolCalls ?? null,
      };
    }
    const u = usage
      ? {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          totalTokens: usage.totalTokens,
          cost: usage.cost,
        }
      : structure.usage;
    if (!u) return null;
    const denom = u.input + u.cacheRead + u.cacheWrite;
    return {
      input: u.input,
      output: u.output,
      cacheRead: u.cacheRead,
      cacheWrite: u.cacheWrite,
      total: u.totalTokens,
      cost: u.cost,
      cacheHit: denom > 0 ? Math.round((u.cacheRead / denom) * 100) : null,
      messages: null,
      toolCalls: null,
    };
  }, [stats, usage, viewingHistory, structure.usage]);

  async function submitCompact() {
    if (!onCompact || submitting || compacting || running) return;
    setSubmitting(true);
    try {
      await onCompact(instructions.trim() || undefined);
      setInstructions("");
      setCompactFormOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  function cancelCompact() {
    if (submitting || compacting) return;
    setCompactFormOpen(false);
  }

  const compactBusy = compacting || submitting;
  const compactDisabled = compactBusy || running;

  function itemLabel(item: ContextStructureItem): string {
    if (item.special === "compaction") return tr("压缩摘要");
    if (item.special === "branch") return tr("分支摘要");
    if (item.special === "image") return tr("图片");
    if (item.special === "turn" && item.turnIndex != null) return tr("第 {n} 轮", { n: item.turnIndex });
    if (item.special === "system") return tr("系统提示与工具定义");
    return item.name;
  }

  function itemKind(item: ContextStructureItem): string {
    if (item.kind) return item.kind;
    if (item.special === "compaction" || item.special === "branch") return "summary";
    if (item.special === "image") return "image";
    if (item.special === "turn") return "turn";
    return item.type;
  }

  const hasData = entries.length > 0 || shownTokens > 0 || structure.estimatedTokens > 0;

  if (!hasData) {
    return <div className="cs-empty-pane">{tr("暂无可展示的上下文数据")}</div>;
  }

  const cat = (key: ContextCategoryKey) => catTokens[key];

  return (
    <div className="cs-root">
      {viewingHistory && (
        <div className="cs-branch-banner" role="status">
          {tr("正在查看历史分支{branch}，以下为估算值，不代表当前活动分支占用", {
            branch: branchName ? `「${branchName}」` : "",
          })}
        </div>
      )}

      {/* 摘要 */}
      <div className="cs-summary">
        <div className="cs-sum-numline">
          <span className="cs-sum-main">
            {windowSize != null ? (
              <>
                {fmtTokens(shownTokens)}
                <span className="cs-sum-den"> / {fmtTokens(windowSize)}</span>
              </>
            ) : (
              fmtTokens(shownTokens)
            )}
          </span>
          {percent != null && (
            <span className={`cs-sum-chip ${level}`}>{tr("已用 {percent}%", { percent })}</span>
          )}
        </div>
        <div className="cs-sum-bar-wrap">
          <div
            className="cs-sum-bar"
            role="progressbar"
            aria-label={tr("上下文占用")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? 0}
          >
            <div
              className={`cs-sum-fill ${level}`}
              style={{
                width: `${Math.min(100, Math.max(0, percent ?? 0))}%`,
                minWidth: shownTokens > 0 ? 6 : undefined,
              }}
            />
          </div>
          {showThreshold && thresholdPct != null && (
            <span
              className="cs-sum-thresh"
              style={{ left: `${Math.max(2, Math.min(98, thresholdPct))}%` }}
              title={tr("可用上下文低于 {tokens} 时由 pi 自动压缩", {
                tokens: fmtTokens(compaction.reserveTokens),
              })}
            />
          )}
        </div>
        <div className="cs-sum-meta">
          <span>{remaining != null ? tr("剩余 {tokens}", { tokens: fmtTokens(remaining) }) : ""}</span>
          {windowSize != null && shownTokens > 0 ? (
            reachedThreshold ? (
              <span className="cs-sum-warn">{tr("接近上限，建议压缩")}</span>
            ) : showThreshold && thresholdPct != null ? (
              <span className="cs-sum-thresh-label">
                {tr("自动压缩阈值 {percent}%", { percent: Math.round(thresholdPct) })}
              </span>
            ) : null
          ) : null}
        </div>
      </div>

      {/* 占用组成 */}
      <div className="cs-sec">
        <div className="cs-sec-title">{tr("占用组成")}</div>
        <div className="cs-stack" aria-label={tr("占用组成")}>
          {CATEGORY_ORDER.map((key) => {
            const pct = catPct[key];
            if (cat(key) <= 0 || pct <= 0) return null;
            return (
              <span
                key={key}
                className={`cs-stack-seg cs-stack-${key}`}
                style={{ width: `${pct}%` }}
                title={`${tr(CATEGORY_LABEL[key])} ${fmtTokens(cat(key))} · ${Math.round(pct)}%`}
              />
            );
          })}
        </div>
        <div className="cs-cat-list">
          {CATEGORY_ORDER.map((key) => (
            <div className="cs-cat-row" key={key}>
              <span className="cs-cat-name">
                <i className={`cs-sw cs-sw-${key}`} />
                {tr(CATEGORY_LABEL[key])}
              </span>
              <span className="cs-cat-val">{fmtTokens(cat(key))}</span>
              <span className="cs-cat-pct">{Math.round(catPct[key])}%</span>
            </div>
          ))}
        </div>
        <p className="cs-foot">
          {tr("按 pi 当前分支有效上下文估算（含压缩摘要、分支摘要与上下文编辑）；系统与工具为差值估算。")}
        </p>
      </div>

      {/* 占用最多的内容 */}
      {topItems.length > 0 && (
        <div className="cs-sec">
          <div className="cs-sec-title">{tr("占用最多的内容")}</div>
          <div className="cs-top-list">
            {visibleTopItems.map((item) => {
              const open = openItemId === item.id;
              return (
                <div key={item.id} className={`cs-top-row${open ? " open" : ""}`}>
                  <button
                    type="button"
                    className="cs-top-head"
                    aria-expanded={open}
                    onClick={() => setOpenItemId(open ? null : item.id)}
                  >
                    <span className="cs-top-kind" title={itemKind(item)}>
                      {itemKind(item)}
                    </span>
                    <span className="cs-top-name" title={itemLabel(item)}>
                      {itemLabel(item)}
                    </span>
                    <span className="cs-top-val">{fmtTokens(item.tokens)}</span>
                    <span className="cs-top-caret" aria-hidden="true">
                      ▸
                    </span>
                  </button>
                  {open && (
                    <div className="cs-top-detail">
                      {item.preview ? <div className="cs-top-preview">{item.preview}</div> : null}
                      {item.entryId && onJumpToEntry && (
                        <button
                          type="button"
                          className="cs-top-link"
                          onClick={() => onJumpToEntry(item.entryId as string)}
                        >
                          {tr("定位到该消息")} →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {topItems.length > TOP_LIMIT && (
            <button
              type="button"
              className="cs-more"
              onClick={() => setShowAllItems((v) => !v)}
            >
              {showAllItems ? tr("收起") : tr("显示全部 {n} 项", { n: topItems.length })}
            </button>
          )}
        </div>
      )}

      {/* 最近轮次增量 */}
      {recentTurns.length > 0 && (
        <div className="cs-sec">
          <div className="cs-sec-title">{tr("最近轮次增量")}</div>
          <div className="cs-turns" role="img" aria-label={tr("最近轮次增量")}>
            {recentTurns.map((t, i) => (
              <span
                key={t.index}
                className={`cs-turn-bar${i === recentTurns.length - 1 ? " last" : ""}`}
                style={{ height: `${Math.max(4, Math.round((t.tokens / maxTurnTokens) * 100))}%` }}
                title={`${tr("第 {n} 轮", { n: t.index })} · ${fmtTokens(t.tokens)}`}
              />
            ))}
          </div>
          <div className="cs-turns-foot">
            <span>{tr("最近 {n} 轮", { n: recentTurns.length })}</span>
            <span>{tr("每轮新增估算")}</span>
          </div>
        </div>
      )}

      {/* 会话累计 */}
      {metrics && (
        <div className="cs-sec">
          <div className="cs-cost-row">
            <span className="cs-sec-title cs-sec-title-inline">{tr("会话累计消耗")}</span>
            <span className="cs-cost">{fmtCost(metrics.cost)}</span>
          </div>
          <div className="cs-metrics">
            <div className="cs-metric">
              <span className="k">{tr("输入")}</span>
              <span className="v">{fmtTokens(metrics.input)}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("输出")}</span>
              <span className="v">{fmtTokens(metrics.output)}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("缓存读取")}</span>
              <span className="v">{fmtTokens(metrics.cacheRead)}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("缓存命中")}</span>
              <span className={`v${metrics.cacheHit != null && metrics.cacheHit >= 50 ? " good" : ""}`}>
                {metrics.cacheHit != null ? `${metrics.cacheHit}%` : "—"}
              </span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("缓存写入")}</span>
              <span className="v dim">{fmtTokens(metrics.cacheWrite)}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("总计")}</span>
              <span className="v">{fmtTokens(metrics.total)}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("消息")}</span>
              <span className="v">{metrics.messages ?? "—"}</span>
            </div>
            <div className="cs-metric">
              <span className="k">{tr("工具调用")}</span>
              <span className="v">{metrics.toolCalls ?? "—"}</span>
            </div>
          </div>
        </div>
      )}

      {/* 会话行为 */}
      <div className="cs-sec">
        <div className="cs-sec-title">{tr("会话行为")}</div>
        <div className="cs-switch-list">
          <div className="cs-switch-row">
            <div>
              <div className="cs-sw-name">{tr("自动压缩")}</div>
              <div className="cs-sw-desc">
                {tr("可用上下文低于 {tokens} 时自动压缩", { tokens: fmtTokens(compaction.reserveTokens) })}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              className="cs-switch"
              aria-checked={autoCompaction === true}
              aria-label={tr("自动压缩")}
              disabled={!canRpc || autoCompaction === null}
              onClick={() => void toggleAutoCompaction()}
              title={tr("pi 在可用上下文低于 {reserve} 时触发自动压缩（压缩后保留约 {keep}）；仅当前会话", {
                reserve: fmtTokens(compaction.reserveTokens),
                keep: fmtTokens(compaction.keepRecentTokens),
              })}
            >
              <span className="cs-switch-thumb" />
            </button>
          </div>
          <div className="cs-switch-row">
            <div>
              <div className="cs-sw-name">{tr("自动重试")}</div>
              <div className="cs-sw-desc">{tr("模型请求失败时自动重试")}</div>
            </div>
            <button
              type="button"
              role="switch"
              className="cs-switch"
              aria-checked={autoRetry === true}
              aria-label={tr("自动重试")}
              disabled={!canRpc || autoRetry === null}
              onClick={() => void toggleAutoRetry()}
              title={tr("模型请求失败时由 pi 自动重试（仅当前会话）")}
            >
              <span className="cs-switch-thumb" />
            </button>
          </div>
        </div>
        {onCompact && (
          <div className="ctx-compact">
            {compactFormOpen ? (
              <div className="ctx-compact-form">
                <input
                  className="ctx-input"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder={tr("压缩关注点（可选，如：保留代码改动）")}
                  aria-label={tr("压缩关注点")}
                  disabled={compactBusy}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitCompact();
                    }
                  }}
                />
                <div className="ctx-compact-actions">
                  <button
                    type="button"
                    className="ctx-btn-ghost"
                    disabled={compactBusy}
                    onClick={cancelCompact}
                  >
                    {tr("取消")}
                  </button>
                  <button
                    type="button"
                    className="ctx-btn-primary"
                    disabled={compactDisabled}
                    onClick={() => void submitCompact()}
                  >
                    {compactBusy ? tr("压缩中…") : tr("开始压缩")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="ctx-compact-btn"
                disabled={compactDisabled}
                onClick={() => setCompactFormOpen(true)}
                title={
                  running
                    ? tr("任务运行中，结束后可压缩")
                    : tr("压缩历史为摘要，释放上下文窗口")
                }
              >
                <CompressIcon size={12} />
                {compactBusy ? tr("压缩中…") : tr("压缩上下文")}
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="cs-error">{error}</div>}
    </div>
  );
}
