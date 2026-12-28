import { useEffect, useMemo, useState } from "react";
import {
  rpcSessionStats,
  rpcSetAutoCompaction,
  rpcSetAutoRetry,
  rpcState,
  type SessionStats,
} from "../api";
import {
  buildContextStructure,
  fmtCost,
  fmtTokens,
  type ContextCategoryKey,
  type ContextStructureItem,
} from "../contextStructure";
import { useT } from "../i18n";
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
  onJumpToEntry?: (entryId: string) => void;
}

const CATEGORY_ORDER: ContextCategoryKey[] = ["sys", "tool", "file", "result", "turn"];
const CATEGORY_LABEL: Record<ContextCategoryKey, string> = {
  sys: "系统提示词",
  tool: "工具",
  file: "文件",
  result: "工具结果",
  turn: "会话内容",
};
const PAGE_SIZE = 8;
const TOP_TURNS = 4;

export function ContextStructurePane({
  cwd,
  sessionFile = null,
  entries,
  tokens = null,
  contextWindow: windowProp = null,
  usage = null,
  modelLabel = "",
  title = "",
  sessionId = "",
  refreshKey = 0,
  onJumpToEntry,
}: ContextStructurePaneProps) {
  const tr = useT();
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [autoCompaction, setAutoCompaction] = useState<boolean | null>(null);
  const [autoRetry, setAutoRetry] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | ContextCategoryKey>("all");
  const [expanded, setExpanded] = useState(false);

  const canRpc = Boolean(cwd && sessionFile);

  useEffect(() => {
    setStats(null);
    setAutoCompaction(null);
    setAutoRetry(null);
    setError(null);
    setFilter("all");
    setExpanded(false);
  }, [cwd, sessionFile]);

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

  const exactTokens = stats?.contextUsage?.tokens ?? null;
  const currentTokens = exactTokens ?? tokens ?? null;
  const windowSize = stats?.contextUsage?.contextWindow ?? windowProp ?? null;

  const structure = useMemo(
    () => buildContextStructure(entries, { tokens: currentTokens }),
    [entries, currentTokens],
  );

  const shownTokens = currentTokens ?? structure.totalTokens;
  const percent =
    windowSize && shownTokens != null ? Math.min(100, Math.round((shownTokens / windowSize) * 100)) : null;
  const remaining =
    windowSize && shownTokens != null ? Math.max(0, windowSize - shownTokens) : null;
  const level: "ok" | "warn" | "danger" =
    percent == null ? "ok" : percent >= 80 ? "danger" : percent >= 60 ? "warn" : "ok";
  const healthLabel =
    level === "ok" ? tr("健康") : level === "warn" ? tr("偏高") : tr("接近上限");

  const avgTurnTokens = useMemo(() => {
    if (structure.turns.length === 0) return 0;
    const sum = structure.turns.reduce((acc, t) => acc + t.tokens, 0);
    return sum > 0 ? sum / structure.turns.length : 0;
  }, [structure.turns]);
  const requestCapacity =
    remaining != null && avgTurnTokens > 0
      ? Math.max(0, Math.round(remaining / avgTurnTokens))
      : null;

  const catTokens = useMemo(() => {
    const out: Record<ContextCategoryKey, number> = { sys: 0, tool: 0, file: 0, result: 0, turn: 0 };
    for (const c of structure.categories) out[c.key] = c.tokens;
    return out;
  }, [structure.categories]);

  const mapTurns = useMemo(() => {
    const sorted = [...structure.turns].sort((a, b) => b.tokens - a.tokens);
    const top = sorted.slice(0, TOP_TURNS);
    const rest = sorted.slice(TOP_TURNS);
    const out: { key: string; label: string; tokens: number }[] = [];
    for (const t of top) {
      out.push({
        key: `turn-${t.index}`,
        label: tr("第 {n} 轮", { n: t.index }),
        tokens: t.tokens,
      });
    }
    if (rest.length > 0) {
      const restTokens = rest.reduce((acc, t) => acc + t.tokens, 0);
      if (restTokens > 0) {
        out.push({
          key: "turn-rest",
          label: tr("其他 {n} 轮", { n: rest.length }),
          tokens: restTokens,
        });
      }
    }
    return out.filter((t) => t.tokens > 0);
  }, [structure.turns, tr]);

  const spark = useMemo(() => {
    if (structure.trend.length === 0) return null;
    const vals =
      structure.trend.length === 1
        ? [structure.trend[0], structure.trend[0]]
        : structure.trend;
    const w = 320;
    const h = 40;
    const pad = 3;
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    const range = max - min || 1;
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - pad - ((v - min) / range) * (h - pad * 2);
      return [x, y] as const;
    });
    const line = pts
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    return { line, area: `${line} L${w},${h} L0,${h} Z` };
  }, [structure.trend]);

  const filteredItems = useMemo(
    () => structure.items.filter((item) => filter === "all" || item.type === filter),
    [structure.items, filter],
  );
  const visibleItems =
    filter === "all" && !expanded ? filteredItems.slice(0, PAGE_SIZE) : filteredItems;
  const maxItemTokens = useMemo(
    () => Math.max(1, ...structure.items.map((i) => i.tokens)),
    [structure.items],
  );

  // 用量统计：优先 RPC，回退到 props / JSONL 聚合
  const metrics = useMemo(() => {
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
    if (usage) {
      const denom = usage.input + usage.cacheRead + usage.cacheWrite;
      return {
        input: usage.input,
        output: usage.output,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite,
        total: usage.totalTokens,
        cost: usage.cost,
        cacheHit: denom > 0 ? Math.round((usage.cacheRead / denom) * 100) : null,
        messages: null,
        toolCalls: null,
      };
    }
    return null;
  }, [stats, usage]);

  function itemLabel(item: ContextStructureItem): string {
    if (item.special === "system") return tr("系统提示词");
    if (item.special === "summary") return tr("历史摘要");
    if (item.special === "image") return tr("图片");
    if (item.special === "turn" && item.turnIndex != null) return tr("第 {n} 轮", { n: item.turnIndex });
    return item.name;
  }

  function selectFilter(next: "all" | ContextCategoryKey) {
    setFilter(next);
    setExpanded(false);
  }

  const hasData = entries.length > 0 || shownTokens > 0 || structure.estimatedTokens > 0;

  if (!hasData) {
    return <div className="cs-empty-pane">{tr("暂无可展示的上下文数据")}</div>;
  }

  const cat = (key: ContextCategoryKey) => catTokens[key];
  const usedWidth =
    windowSize && percent != null
      ? `${Math.min(94, Math.max(44, 44 + (percent - 10) * 0.62))}%`
      : "100%";
  const cache = structure.cache;
  const showRemain = windowSize != null && percent != null && remaining != null;

  return (
    <div className="cs-root">
      {(modelLabel || sessionId) && (
        <div className="cs-meta">
          {modelLabel && <span className="cs-model">{modelLabel}</span>}
        </div>
      )}

      {/* 顶部概览 */}
      <div className="cs-overview">
        <div className="cs-ov-col">
          <div className="cs-ov-label">
            {tr("已用上下文")}
            {percent != null && <span className={`cs-health ${level}`}>{healthLabel}</span>}
          </div>
          <div className="cs-ov-big">
            <span>{fmtTokens(shownTokens)}</span>
            {windowSize != null && <span className="cs-ov-den"> / {fmtTokens(windowSize)} token</span>}
          </div>
          {windowSize != null && (
            <div
              className="cs-ov-sub"
              title={tr("按当前平均每轮占用估算，仅供参考")}
            >
              <span className="cs-ov-chunk">{tr("已用 {percent}%", { percent: percent ?? 0 })} ·</span>{" "}
              {requestCapacity != null && (
                <span className="cs-ov-chunk">
                  {tr("约还能容纳 {n} 个请求", { n: requestCapacity })}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="cs-ov-col">
          <div className="cs-ov-label">{tr("提示词缓存")}</div>
          {cache ? (
            <>
              <div className="cs-ov-big">
                <span>{`${cache.hitPct.toFixed(2)}%`}</span>
                <span className="cs-ov-den"> {tr("命中")}</span>
              </div>
              <div className="cs-cachebar">
                <i style={{ width: `${Math.min(100, Math.max(0, cache.hitPct))}%` }} />
              </div>
              <div className="cs-ov-sub">
                <b>{fmtTokens(cache.cached)}</b> {tr("来自缓存")} · <b>{fmtTokens(cache.fresh)}</b> {tr("新增")}
              </div>
            </>
          ) : (
            <div className="cs-ov-empty">—</div>
          )}
        </div>
      </div>

      {/* 上下文地图 */}
      <div className="cs-sec">
        <div className="cs-sec-title">{tr("上下文地图")}</div>
        <div className="cs-map">
          <div className="cs-map-used" style={{ width: usedWidth }}>
            {(cat("sys") > 0 || cat("tool") > 0) && (
              <div className="cs-map-col cs-col1">
                {cat("sys") > 0 && (
                  <div
                    className="cs-tm-block cs-cat-sys"
                    style={{ flexGrow: cat("sys") }}
                    title={`${tr("系统提示词")} · ${fmtTokens(cat("sys"))}`}
                  >
                    <b>{tr("系统提示词")}</b>
                    <span>{fmtTokens(cat("sys"))}</span>
                  </div>
                )}
                {cat("tool") > 0 && (
                  <div
                    className="cs-tm-block cs-cat-tool"
                    style={{ flexGrow: cat("tool") }}
                    title={`${tr("工具")} · ${fmtTokens(cat("tool"))}`}
                  >
                    <b>{tr("工具")}</b>
                    <span>{fmtTokens(cat("tool"))}</span>
                  </div>
                )}
              </div>
            )}
            {(cat("file") > 0 || cat("result") > 0) && (
              <div className="cs-map-col cs-col2">
                {cat("file") > 0 && (
                  <div
                    className="cs-tm-block cs-cat-file"
                    style={{ flexGrow: cat("file") }}
                    title={`${tr("文件")} · ${fmtTokens(cat("file"))}`}
                  >
                    <b>{tr("文件")}</b>
                    <span>{fmtTokens(cat("file"))}</span>
                  </div>
                )}
                {cat("result") > 0 && (
                  <div
                    className="cs-tm-block cs-cat-result"
                    style={{ flexGrow: cat("result") }}
                    title={`${tr("工具结果")} · ${fmtTokens(cat("result"))}`}
                  >
                    <b>{tr("工具结果")}</b>
                    <span>{fmtTokens(cat("result"))}</span>
                  </div>
                )}
              </div>
            )}
            {mapTurns.length > 0 && (
              <div className="cs-map-col cs-col3">
                {mapTurns.map((t) => (
                  <div
                    key={t.key}
                    className="cs-tm-block cs-cat-turn"
                    style={{ flexGrow: t.tokens }}
                    title={`${t.label} · ${fmtTokens(t.tokens)}`}
                  >
                    <b>{t.label}</b>
                    <span>{fmtTokens(t.tokens)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {showRemain && (
            <div className="cs-tm-remain">
              <b>{tr("剩余空间")}</b>
              <span>
                {fmtTokens(remaining)} · {Math.max(0, 100 - (percent ?? 0))}%
              </span>
            </div>
          )}
        </div>
        <div className="cs-legend">
          {CATEGORY_ORDER.map((key) => (
            <span key={key}>
              <i className={`cs-sw cs-sw-${key}`} />
              {tr(CATEGORY_LABEL[key])} <b>{fmtTokens(cat(key))}</b>
            </span>
          ))}
          {showRemain && (
            <span>
              <i className="cs-sw cs-sw-remain" />
              {tr("剩余空间")} <b>{fmtTokens(remaining)}</b>
            </span>
          )}
        </div>
        <p className="cs-foot">
          {tr("已用区域为可读性放大显示；按当前分支消息内容估算（约 4 字符 / token），系统提示与工具定义按差值估算（含估算误差）。")}
        </p>
      </div>

      {/* 内容列表 */}
      <div className="cs-sec">
        <div className="cs-sec-title">{tr("内容")}</div>
        <div className="cs-filters" role="tablist" aria-label={tr("按类型筛选")}>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            className={`cs-fchip${filter === "all" ? " active" : ""}`}
            onClick={() => selectFilter("all")}
          >
            {tr("全部")}
          </button>
          {CATEGORY_ORDER.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`cs-fchip${filter === key ? " active" : ""}`}
              onClick={() => selectFilter(key)}
            >
              {tr(CATEGORY_LABEL[key])}
            </button>
          ))}
        </div>
        <div className="cs-items">
          {visibleItems.map((item) => {
            const clickable = Boolean(item.entryId && onJumpToEntry);
            return (
              <button
                key={item.id}
                type="button"
                className="cs-item"
                aria-disabled={!clickable}
                title={item.detail ? `${itemLabel(item)} · ${item.detail}` : itemLabel(item)}
                onClick={() => {
                  if (clickable && item.entryId) onJumpToEntry?.(item.entryId);
                }}
              >
                <i className={`cs-item-dot cs-dot-${item.type}`} />
                <span className="cs-item-name">{itemLabel(item)}</span>
                {item.tag && <span className="cs-item-tag">{item.tag}</span>}
                <span className="cs-item-bar">
                  <i
                    className={`cs-dot-${item.type}`}
                    style={{ width: `${Math.max(4, (item.tokens / maxItemTokens) * 100)}%` }}
                  />
                </span>
                <span className="cs-item-val">{fmtTokens(item.tokens)}</span>
              </button>
            );
          })}
        </div>
        {filteredItems.length === 0 && <div className="cs-empty">{tr("该类型暂无内容")}</div>}
        {filter === "all" && filteredItems.length > PAGE_SIZE && (
          <button
            type="button"
            className="cs-more"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? tr("收起") : tr("显示全部 {n} 项", { n: filteredItems.length })}
          </button>
        )}
      </div>

      {/* 会话趋势 */}
      {(spark || structure.requestCount > 0) && (
        <div className="cs-sec">
          <div className="cs-sess-head">
            <span className="cs-sess-path">
              Pi <i>›</i> {title || tr("当前会话")}
              {sessionId && (
                <>
                  {" "}
                  <i>›</i> #{sessionId.slice(0, 8)}
                </>
              )}
            </span>
            {structure.turns.length > 0 && (
              <span className="cs-sess-turns">{tr("{n} 轮", { n: structure.turns.length })}</span>
            )}
          </div>
          {spark && (
            <div className="cs-spark" aria-hidden="true">
              <svg viewBox="0 0 320 40" preserveAspectRatio="none" role="img">
                <title>{tr("会话上下文趋势")}</title>
                <path className="cs-spark-area" d={spark.area} />
                <path className="cs-spark-line" d={spark.line} />
              </svg>
            </div>
          )}
          <div className="cs-sess-foot">
            <span>{tr("本会话")}</span>
            <span>{tr("{n} 个请求", { n: structure.requestCount })}</span>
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
              <div className="cs-sw-desc">{tr("占用达到 80% 时自动压缩历史")}</div>
            </div>
            <button
              type="button"
              role="switch"
              className="cs-switch"
              aria-checked={autoCompaction === true}
              aria-label={tr("自动压缩")}
              disabled={!canRpc || autoCompaction === null}
              onClick={() => void toggleAutoCompaction()}
              title={tr("上下文接近上限时由 pi 自动压缩（仅当前会话）")}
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
      </div>

      {error && <div className="cs-error">{error}</div>}
    </div>
  );
}
