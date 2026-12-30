import { useEffect, useMemo, useRef, useState } from "react";
import {
  rpcLive,
  rpcSessionStats,
  type ModelInfo,
  type SessionStats,
} from "../api";
import {
  DEFAULT_COMPACTION_SETTINGS,
  contextLevelOf,
  loadCompactionSettings,
  usableContextTokens,
  type CompactionSettings,
} from "../compactionSettings";
import { fmtTokens } from "../contextStructure";
import {
  ArrowRightIcon,
  CompressIcon,
  GaugeIcon,
  RefreshIcon,
} from "./Icons";
import { useT } from "../i18n";

interface ContextMeterProps {
  cwd: string;
  sessionFile: string;
  /** 模型标识（provider/modelId），用于兜底查 contextWindow */
  modelLabel?: string;
  /** 服务端从 session JSONL 解析出的当前上下文 tokens（无需启动 RPC 进程） */
  initialTokens?: number | null;
  /** 服务端解析出的 contextWindow */
  initialWindow?: number | null;
  /** 外部触发刷新（如 agent_settled 后 reloadTick 变化） */
  refreshKey?: number;
  running?: boolean;
  compacting?: boolean;
  onCompact?: (instructions?: string) => void | Promise<void>;
  /** 在右侧边栏打开「上下文」结构面板 */
  onOpenDetails?: () => void;
}

const MODELS_CACHE_KEY = "pi-station:models";

function lookupWindowFromCache(label?: string): number | undefined {
  if (!label) return undefined;
  try {
    const raw = localStorage.getItem(MODELS_CACHE_KEY);
    if (!raw) return undefined;
    const list = JSON.parse(raw) as ModelInfo[];
    const hit = list.find((m) => label === `${m.provider}/${m.id}` || label === m.id);
    return hit?.contextWindow;
  } catch {
    return undefined;
  }
}

export function ContextMeter({
  cwd,
  sessionFile,
  modelLabel = "",
  initialTokens = null,
  initialWindow = null,
  refreshKey = 0,
  running = false,
  compacting = false,
  onCompact,
  onOpenDetails,
}: ContextMeterProps) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const [compactFormOpen, setCompactFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [compaction, setCompaction] = useState<CompactionSettings>({ ...DEFAULT_COMPACTION_SETTINGS });
  const wrapRef = useRef<HTMLDivElement>(null);

  // 读取 pi 的 compaction 配置，阈值按 pi 的「可用上下文 < reserveTokens」语义计算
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

  async function load() {
    setLoading(true);
    try {
      const data = await rpcSessionStats(cwd, sessionFile);
      setStats(data);
      setError(null);
    } catch (e: unknown) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  // 压缩表单：确认后才发送，成功后收起并清空关注点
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

  // 切换会话时清掉上个会话的 RPC 统计（随后自动回退到本地解析的 initialTokens）
  useEffect(() => {
    setStats(null);
    setError(null);
    setInstructions("");
    setCompactFormOpen(false);
    setSubmitting(false);
  }, [cwd, sessionFile]);

  // 卡片打开时，轮次结束后顺手刷新精确值
  useEffect(() => {
    if (!open || refreshKey === 0) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // 首次挂载 / 切会话时：若已有 RPC host 则静默取一次精确值覆盖本地估算；没有 host 就只靠本地值，不额外起进程
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      rpcLive(sessionFile)
        .then((lv) => {
          if (!alive || !lv.host) return;
          return rpcSessionStats(cwd, sessionFile);
        })
        .then((data) => {
          if (alive && data) setStats(data);
        })
        .catch(() => {
          // 本地估算值仍然可用，忽略预热失败
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [cwd, sessionFile]);

  useEffect(() => {
    if (!open) return;
    void load();
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 本地解析（来自 JSONL）+ RPC 精确值：哪个新用哪个
  const cu = stats?.contextUsage;
  const contextWindow = useMemo(
    () => cu?.contextWindow ?? initialWindow ?? lookupWindowFromCache(modelLabel) ?? null,
    [cu?.contextWindow, initialWindow, modelLabel],
  );
  // pi 在压缩后、下一次 assistant 响应前会返回 tokens: null，此时回退到服务端按 JSONL 估算的大小
  const tokens = cu?.tokens ?? initialTokens;
  const percent =
    tokens != null && contextWindow
      ? Math.min(100, Math.round((tokens / contextWindow) * 100))
      : null;
  const level = contextLevelOf(tokens, contextWindow, compaction.reserveTokens);
  const remaining = tokens != null && contextWindow != null ? Math.max(0, contextWindow - tokens) : null;
  const usableTokens = usableContextTokens(contextWindow, compaction.reserveTokens);
  const thresholdPct =
    contextWindow && usableTokens != null ? (usableTokens / contextWindow) * 100 : null;
  const showThreshold = thresholdPct != null && thresholdPct > 0 && thresholdPct < 100;
  const reachedThreshold = tokens != null && usableTokens != null && tokens >= usableTokens;
  const compactBusy = compacting || submitting;
  const compactDisabled = compactBusy || loading || running;

  return (
    <div className="hint-menu" ref={wrapRef}>
      <button
        type="button"
        className="hint-btn with-icon"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={tr("上下文窗口占用")}
      >
        <GaugeIcon size={14} />
        <span className="hint-btn-label">{tr("上下文")}</span>
        {percent != null && (
          <>
            <span className="hint-btn-value">{percent}%</span>
            <span className="ctx-mini-bar" aria-hidden="true">
              <span
                className={`ctx-mini-fill ${level}`}
                style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
              />
            </span>
          </>
        )}
      </button>
      {open && (
        <div className="hint-pop ctx-pop" role="dialog" aria-label={tr("上下文窗口")}>
          <div className="ctx-head">
            <span>{tr("上下文窗口")}</span>
            <span className="ctx-head-btns">
              <button
                type="button"
                className="ctx-refresh"
                onClick={() => void load()}
                disabled={loading || running || compacting}
                title={tr("刷新统计数据")}
                aria-label={tr("刷新统计数据")}
              >
                <RefreshIcon size={12} className={loading ? "ctx-spin" : undefined} />
              </button>
            </span>
          </div>

          <div className="ctx-numline">
            <span className="ctx-num-main">
              {tokens != null && contextWindow ? (
                <>
                  {fmtTokens(tokens)}
                  <span className="ctx-num-den"> / {fmtTokens(contextWindow)}</span>
                </>
              ) : contextWindow ? (
                tr("上限 {total}", { total: fmtTokens(contextWindow) })
              ) : (
                tr("暂不可用")
              )}
            </span>
            {percent != null && <span className={`ctx-chip ${level}`}>{tr("已用 {percent}%", { percent })}</span>}
          </div>
          <div className="ctx-bar-wrap">
            <div
              className="ctx-bar"
              role="progressbar"
              aria-label={tr("上下文占用")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? 0}
            >
              <div
                className={`ctx-bar-fill ${level}`}
                style={{
                  width: `${Math.min(100, Math.max(0, percent ?? 0))}%`,
                  minWidth: tokens != null && tokens > 0 ? 6 : undefined,
                }}
              />
            </div>
            {showThreshold && thresholdPct != null && (
              <span
                className="ctx-thresh"
                style={{ left: `${Math.max(2, Math.min(98, thresholdPct))}%` }}
                title={tr("可用上下文低于 {tokens} 时由 pi 自动压缩", {
                  tokens: fmtTokens(compaction.reserveTokens),
                })}
              />
            )}
          </div>
          <div className="ctx-bar-meta">
            <span>{remaining != null ? tr("剩余 {tokens}", { tokens: fmtTokens(remaining) }) : ""}</span>
            {tokens != null && contextWindow != null ? (
              reachedThreshold ? (
                <span className="ctx-warn">{tr("接近上限，建议压缩")}</span>
              ) : showThreshold && thresholdPct != null ? (
                <span className="ctx-thresh-label">
                  {tr("自动压缩阈值 {percent}%", { percent: Math.round(thresholdPct) })}
                </span>
              ) : null
            ) : null}
          </div>

          {(onCompact || onOpenDetails) && (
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
                    <button type="button" className="ctx-btn-ghost" disabled={compactBusy} onClick={cancelCompact}>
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
                <div className="ctx-actions">
                  {onCompact && (
                    <button
                      type="button"
                      className="ctx-compact-btn"
                      disabled={compactDisabled}
                      onClick={() => setCompactFormOpen(true)}
                      title={tr("压缩历史为摘要，释放上下文窗口")}
                    >
                      <CompressIcon size={12} />
                      {compactBusy ? tr("压缩中…") : tr("压缩上下文")}
                    </button>
                  )}
                  {onOpenDetails && (
                    <button
                      type="button"
                      className={`ctx-detail-btn${onCompact ? "" : " ctx-detail-wide"}`}
                      onClick={() => {
                        setOpen(false);
                        onOpenDetails();
                      }}
                      title={tr("在右侧边栏查看上下文结构")}
                    >
                      {tr("上下文结构")}
                      <ArrowRightIcon size={12} />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {error && <div className="model-empty">{error}</div>}
        </div>
      )}
    </div>
  );
}
